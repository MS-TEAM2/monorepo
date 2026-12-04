import { ChevronRight, MapPin } from "lucide-react";

import { StreetScene } from "@/components/illustrations";
import { PageIntro } from "@/components/screens/page-intro";

/**
 * S05 진단 결과를 진단 없이 열었을 때의 빈 상태 (SCRUM-361).
 * 새로고침하거나 주소로 바로 들어오면 보관한 진단이 없다. 기본 위치의 "월 0만원" 손익을 결과처럼 보여 주지 않고,
 * 진단 입력(S04)이 자리를 못 골랐을 때 보여 주는 안내와 같은 방식으로 지도에서 시작하게 한다.
 */
export function DiagnosisReportEmpty({ onPickOnMap }: { onPickOnMap: () => void }) {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageIntro eyebrow="진단 결과" title="진단 결과" />
      <section
        aria-label="진단 결과 없음"
        className="space-y-5 rounded-3xl border border-border bg-card p-5 py-8 text-center shadow-sm"
      >
        <StreetScene className="mx-auto max-w-xs" />
        <div className="space-y-1.5">
          <p className="text-lg font-extrabold text-foreground">아직 진단한 결과가 없어요</p>
          <p className="text-[15px] text-ink-500">
            상권지도에서 동과 업종을 고르고 진단하면
            <br />
            생존확률과 손익을 여기서 볼 수 있어요.
          </p>
        </div>
        <button
          type="button"
          onClick={onPickOnMap}
          className="flex min-h-12 w-full items-center justify-center gap-1 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          <MapPin className="size-5" aria-hidden="true" />
          상권지도에서 고르기
          <ChevronRight className="size-5" aria-hidden="true" />
        </button>
      </section>
    </div>
  );
}
