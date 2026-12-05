"use client";

import { Bell, BellOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { notify } from "@/components/feedback/toast";
import { Switch } from "@/components/ui/switch";
import { useAppInfo } from "@/hooks/use-app-info";
import { getPushSettings, setHourlyReminder, type PushSettings } from "@/lib/api/push";
import {
  getPushPermission,
  isPushOptedOut,
  openPushSettings,
  registerPush,
  setPushOptOut,
  supportsPush,
  supportsPushSettings,
  unregisterPush,
  type PushPermission,
} from "@/lib/push";
import { useSessionStatus } from "@/lib/use-session";

function loadPushState(): Promise<[PushPermission, PushSettings | null]> {
  return Promise.all([getPushPermission(), getPushSettings().catch(() => null)]);
}

/**
 * 설정 화면의 푸시 알림 on/off (F18·F19, SCRUM-381). 알림 종류별로 나누지 않고 하나의 스위치로 켜고 끈다.
 * - 켜면: 이 기기를 서버에 등록한다. 권한을 아직 묻지 않았다면 허용 창을 띄운다.
 * - 끄면: 이 기기를 서버에서 지워 모든 알림을 받지 않는다. 앱을 다시 열어도 다시 켜지지 않는다.
 * - OS 에서 차단했다면 켤 수 없어 설정 앱으로 안내한다(iOS 는 한 번 거부하면 앱이 다시 물을 수 없다).
 * iPhone 앱이 아니면 스위치를 잠그고 이유를 알린다.
 */
export function PushSettingsCard() {
  const info = useAppInfo();
  const session = useSessionStatus();
  const enabled = supportsPush(info);
  const canCheck = supportsPushSettings(info);
  const [settings, setSettings] = useState<PushSettings | null>(null);
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const [busy, setBusy] = useState(false);
  const loggedIn = session === "logged_in";

  const apply = useCallback(([nextPermission, nextSettings]: [PushPermission, PushSettings | null]) => {
    setPermission(nextPermission);
    setSettings(nextSettings);
  }, []);
  const refresh = useCallback(() => loadPushState().then(apply), [apply]);

  useEffect(() => {
    if (!enabled || !loggedIn) return;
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
  }, [enabled, loggedIn, apply]);

  const denied = permission === "denied";
  const on = enabled && loggedIn && !denied && settings !== null && settings.registered && settings.hourly_reminder;
  const unavailable = !enabled || !loggedIn;

  async function toggle(next: boolean) {
    setBusy(true);
    try {
      if (next) {
        setPushOptOut(false);
        // 이미 등록한 기기에서 정기 알림만 꺼져 있었다면 다시 켠다. 그 밖에는 이 기기를 등록한다
        if (settings?.registered) setSettings(await setHourlyReminder(true));
        else {
          const result = await registerPush({ prompt: true });
          await refresh();
          if (result === "denied") {
            notify.info("알림이 차단돼 있어요", { description: "기기 설정에서 알림을 허용해 주세요." });
          } else if (result !== "registered") {
            notify.error("알림을 켜지 못했어요", { description: "잠시 뒤 다시 시도해 주세요." });
          }
        }
      } else {
        setPushOptOut(true);
        await unregisterPush();
        await refresh();
      }
    } catch {
      notify.error("알림 설정을 바꾸지 못했어요", { description: "잠시 뒤 다시 시도해 주세요." });
      await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const hint = !enabled
    ? "iPhone 앱에서 켜고 끌 수 있어요"
    : !loggedIn
      ? "로그인하면 알림을 받을 수 있어요"
      : denied
        ? "기기에서 알림이 차단돼 있어요"
        : on
          ? "계약서 분석 결과와 창업 준비 소식을 알려 드려요"
          : isPushOptedOut() || settings !== null
            ? "꺼져 있어요. 켜면 계약서 분석이 끝났을 때 알려 드려요"
            : "불러오는 중이에요";

  return (
    <section aria-label="푸시 알림" className="space-y-3 rounded-2xl border border-border bg-card px-4 py-3">
      <div className="flex min-h-12 items-center gap-3">
        {denied ? (
          <BellOff className="size-5 shrink-0 text-warning-700" aria-hidden="true" />
        ) : (
          <Bell className="size-5 shrink-0 text-ink-400" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p id="push-toggle-label" className="text-[15px] font-bold text-foreground">
            푸시 알림
          </p>
          <p className="text-xs text-ink-500">{hint}</p>
        </div>
        <Switch
          aria-labelledby="push-toggle-label"
          checked={on}
          disabled={busy || unavailable || denied || (enabled && loggedIn && settings === null)}
          onCheckedChange={(next) => void toggle(next)}
        />
      </div>

      {denied && (
        <div role="note" className="space-y-2 rounded-xl border border-warning-line bg-warning-soft p-3 text-sm">
          <p className="font-bold text-warning-700">알림을 차단해서 알림이 가지 않아요</p>
          <p className="text-ink-600">
            계약서 분석이 끝나도 알려 드리지 못해요. 앱을 열어 분석 결과를 직접 확인해야 해요.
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
    </section>
  );
}
