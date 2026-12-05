"use client";

import { Bell, BellOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { notify } from "@/components/feedback/toast";
import { Skeleton } from "@/components/ui/skeleton";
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
import { useSessionStatus } from "@/lib/use-session";

function loadPushState(): Promise<[PushPermission, PushSettings | null]> {
  return Promise.all([getPushPermission(), getPushSettings().catch(() => null)]);
}

/**
 * 설정 화면의 푸시 알림 on/off (F19, SCRUM-381). 계약서 분석 결과 알림(F18)을 뺀 정기 알림만 켜고 끈다.
 * - 켜면: 이미 등록한 기기는 정기 알림을 다시 켜고, 아직 등록하지 않았다면 이 기기를 등록한다(권한을 묻지 않았다면 허용 창).
 * - 끄면: 정기 알림만 멈춘다. 계약서 분석 결과 알림은 계속 받는다.
 * - OS 에서 알림을 차단했다면 켤 수 없어 설정 앱으로 안내한다(iOS 는 한 번 거부하면 앱이 다시 물을 수 없다).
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
      if (!next || settings?.registered) {
        setSettings(await setHourlyReminder(next));
      } else {
        const result = await registerPush({ prompt: true });
        await refresh();
        if (result === "denied") {
          notify.info("알림이 차단돼 있어요", { description: "기기 설정에서 알림을 허용해 주세요." });
        } else if (result !== "registered") {
          notify.error("알림을 켜지 못했어요", { description: "잠시 뒤 다시 시도해 주세요." });
        }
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
          ? "상권·진단·지원정책 등 창업 준비 소식을 알려 드려요"
          : settings !== null
            ? "꺼져 있어요. 계약서 분석 결과 알림은 계속 받아요"
            : null; // 설정을 불러오는 중. 글자 대신 움직이는 자리로 보여 준다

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
          {hint === null ? (
            <div role="status">
              <Skeleton className="h-3.5 w-44 rounded-sm" aria-hidden="true" />
              <span className="sr-only">알림 설정을 불러오는 중이에요</span>
            </div>
          ) : (
            <p className="text-xs text-ink-500">{hint}</p>
          )}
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
            계약서 분석이 끝나도 알려 드리지 못해요. 앱을 열어 분석 결과를 직접 확인해야 해요. 창업 준비 소식도 받을 수
            없어요.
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
