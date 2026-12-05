"use client";

import { Bell, BellOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { notify } from "@/components/feedback/toast";
import { Switch } from "@/components/ui/switch";
import { useAppInfo } from "@/hooks/use-app-info";
import { getPushSettings, setHourlyReminder, type PushSettings } from "@/lib/api/push";
import {
  getPushPermission,
  openPushSettings,
  registerPush,
  supportsPush,
  supportsPushSettings,
  type PushPermission,
} from "@/lib/push";

function loadPushState(): Promise<[PushPermission, PushSettings | null]> {
  return Promise.all([getPushPermission(), getPushSettings().catch(() => null)]);
}

/**
 * 마이페이지의 푸시 알림 설정 (F18·F19, SCRUM-380). iPhone 앱에서 로그인한 사용자에게만 보인다.
 * - 허용: 계약서 분석 결과 알림을 받는다. 1시간마다 창업 알림은 스위치로 켜고 끈다.
 * - 아직 묻지 않음: 허용 버튼으로 권한을 요청한다.
 * - 차단: 알림이 가지 않는다고 알리고 OS 설정으로 보낸다(iOS 는 한 번 거부하면 앱이 다시 물을 수 없다).
 */
export function PushSettingsRow() {
  const info = useAppInfo();
  const enabled = supportsPush(info);
  const canCheck = supportsPushSettings(info);
  const [settings, setSettings] = useState<PushSettings | null>(null);
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = useCallback(([nextPermission, nextSettings]: [PushPermission, PushSettings | null]) => {
    setPermission(nextPermission);
    setSettings(nextSettings);
  }, []);
  const refresh = useCallback(() => loadPushState().then(apply), [apply]);

  useEffect(() => {
    if (!enabled) return;
    let ignore = false;
    const load = () =>
      loadPushState().then((state) => {
        if (!ignore) apply(state);
      });
    void load();
    // 설정 앱에서 허용하고 돌아오면 바로 반영한다
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      ignore = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, apply]);

  // 허용했는데 아직 이 기기를 서버에 등록하지 않았다면(설정 앱에서 막 허용한 경우) 지금 등록한다
  useEffect(() => {
    if (permission === "granted" && settings !== null && !settings.registered) {
      void registerPush({ prompt: false }).then(refresh);
    }
  }, [permission, settings, refresh]);

  if (!enabled || settings === null) return null;

  const denied = permission === "denied";
  const undetermined = permission === "undetermined";

  async function allow() {
    setBusy(true);
    try {
      await registerPush({ prompt: true });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function toggle(next: boolean) {
    setBusy(true);
    try {
      setSettings(await setHourlyReminder(next));
    } catch {
      notify.error("알림 설정을 바꾸지 못했어요", { description: "잠시 뒤 다시 시도해 주세요." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="푸시 알림" className="space-y-2 rounded-2xl border border-border bg-card px-4 py-3">
      <div className="flex min-h-11 items-center gap-3">
        {denied ? (
          <BellOff className="size-5 text-warning-700" aria-hidden="true" />
        ) : (
          <Bell className="size-5 text-ink-400" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold text-foreground">푸시 알림</p>
          <p className="text-xs text-ink-500">
            {denied || undetermined
              ? "꺼져 있어요"
              : settings.registered
                ? "계약서 분석이 끝나면 알림으로 알려 드려요"
                : "기기 설정에서 알림을 허용하면 받을 수 있어요"}
          </p>
        </div>
        {undetermined && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void allow()}
            className="min-h-11 shrink-0 rounded-xl bg-primary px-4 text-sm font-extrabold text-primary-foreground hover:bg-primary-hover"
          >
            허용하기
          </button>
        )}
      </div>

      {denied && (
        <div role="note" className="space-y-2 rounded-xl border border-warning-line bg-warning-soft p-3 text-sm">
          <p className="font-bold text-warning-700">알림을 차단해서 알림이 가지 않아요</p>
          <p className="text-ink-600">
            계약서 분석이 끝나도 알려 드리지 못해요. 앱을 열어 분석 결과를 직접 확인해야 해요. 1시간마다 오는 창업
            알림도 받을 수 없어요.
          </p>
          {canCheck && (
            <button
              type="button"
              onClick={() => void openPushSettings()}
              className="flex min-h-11 w-full items-center justify-center rounded-xl border border-input bg-card px-4 font-bold text-ink-700"
            >
              설정에서 허용하기
            </button>
          )}
        </div>
      )}

      {!denied && !undetermined && (
        <div className="flex min-h-11 items-center gap-3 border-t border-border pt-2">
          <p id="hourly-reminder-label" className="min-w-0 flex-1 text-sm font-bold text-foreground">
            1시간마다 창업 알림
          </p>
          <Switch
            aria-labelledby="hourly-reminder-label"
            checked={settings.hourly_reminder}
            disabled={busy || !settings.registered}
            onCheckedChange={(next) => void toggle(next)}
          />
        </div>
      )}
    </section>
  );
}
