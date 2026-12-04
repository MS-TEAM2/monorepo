"use client";

import { Bell } from "lucide-react";
import { useEffect, useState } from "react";

import { notify } from "@/components/feedback/toast";
import { Switch } from "@/components/ui/switch";
import { useAppInfo } from "@/hooks/use-app-info";
import { getPushSettings, setHourlyReminder, type PushSettings } from "@/lib/api/push";
import { supportsPush } from "@/lib/push";

/**
 * 마이페이지의 정기 알림(1시간마다) 켜기·끄기 (F19). iPhone 앱에서 로그인한 사용자에게만 보인다.
 * 알림을 허용하지 않았으면(등록한 기기가 없으면) 스위치를 잠그고 이유를 알려 준다.
 * 계약서 분석 알림은 이 설정과 상관없이 온다.
 */
export function PushSettingsRow() {
  const info = useAppInfo();
  const enabled = supportsPush(info);
  const [settings, setSettings] = useState<PushSettings | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    getPushSettings(controller.signal).then(setSettings, () => {});
    return () => controller.abort();
  }, [enabled]);

  if (!enabled || settings === null) return null;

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
    <div className="flex min-h-12 items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2">
      <Bell className="size-5 text-ink-400" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p id="hourly-reminder-label" className="text-[15px] font-bold text-foreground">
          1시간마다 창업 알림
        </p>
        {!settings.registered && <p className="text-xs text-ink-400">기기 설정에서 알림을 허용하면 켤 수 있어요.</p>}
      </div>
      <Switch
        aria-labelledby="hourly-reminder-label"
        checked={settings.hourly_reminder}
        disabled={busy || !settings.registered}
        onCheckedChange={(next) => void toggle(next)}
      />
    </div>
  );
}
