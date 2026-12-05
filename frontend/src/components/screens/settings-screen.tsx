"use client";

import { PageIntro } from "@/components/screens/page-intro";
import { PageShell } from "@/components/screens/page-shell";
import { PushSettingsCard } from "@/components/screens/push-settings";

/** 마이페이지 > 더 보기 > 설정 (SCRUM-381). 알림처럼 기기에서 바꾸는 설정을 모은다 */
export function SettingsScreen() {
  return (
    <PageShell back={{ fallbackHref: "/saved", label: "마이페이지" }}>
      <div className="mx-auto max-w-xl space-y-4">
        <PageIntro title="설정" />
        <section aria-labelledby="settings-notification" className="space-y-2">
          <h2 id="settings-notification" className="text-base font-extrabold text-ink-600">
            알림
          </h2>
          <PushSettingsCard />
        </section>
      </div>
    </PageShell>
  );
}
