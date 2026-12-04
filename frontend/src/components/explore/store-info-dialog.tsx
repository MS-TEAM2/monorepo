"use client";

import { Crosshair, Lock, MapPin, Sparkles, Store, TrainFront } from "lucide-react";
import { useEffect, useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Store as StoreItem } from "@/lib/mock/startup/types";
import { loadNearestStationLine, stationQueryPoint, type StationLine } from "@/lib/nearest-station";
import { categoryIconSvg } from "@/lib/store-markers";
import { cn } from "@/lib/utils";

/** 매장 정보 창 위쪽 뱃지. 높이를 고정하고 줄 높이를 1로 둬 글자가 위아래 가운데에 온다 */
const BADGE = "inline-flex h-6 items-center justify-center rounded-full px-2.5 text-xs leading-none font-bold";

export type StoreInfo = StoreItem & { distM: number; inside: boolean };

/**
 * 지도에서 매장 마커를 누르면 화면 가운데에 뜨는 매장 정보 창. 웹·앱 모두 같은 창을 쓴다.
 * - 영업 매장: 업종·상호·인허가 연도·핀에서 거리. 1년 안에 연 가게는 표시한다.
 * - 영업 매장은 가까운 지하철역(A42)을 한 줄로 더한다. 불러오는 중·역 없음·실패면 줄을 숨긴다(SCRUM-364).
 * - 1년 내 폐업 매장: 업종·상호(서버가 한 글자를 가려서 준다)·폐업일·핀에서 거리. 지하철역은 부르지 않는다.
 * `이 자리 중심으로 보기`를 누르면 관심 상권 핀을 그 매장 자리로 옮긴다(지도를 눌러 핀을 옮기는 것과 같다).
 */
export function StoreInfoDialog({
  store,
  radiusM,
  onClose,
  onCenterHere,
}: {
  store: StoreInfo | null;
  radiusM: number;
  onClose: () => void;
  /** 없으면(위치를 고를 수 없는 단계) 버튼을 두지 않는다 */
  onCenterHere?: (store: StoreInfo) => void;
}) {
  return (
    <Dialog open={store !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 overflow-hidden rounded-3xl p-0 sm:max-w-sm">
        {store && <StoreInfoBody store={store} radiusM={radiusM} onClose={onClose} onCenterHere={onCenterHere} />}
      </DialogContent>
    </Dialog>
  );
}

function StoreInfoBody({
  store,
  radiusM,
  onClose,
  onCenterHere,
}: {
  store: StoreInfo;
  radiusM: number;
  onClose: () => void;
  onCenterHere?: (store: StoreInfo) => void;
}) {
  const closed = store.status === "closed_1y";
  const stationLine = useNearestStationLine(store);
  const radiusLabel = radiusM >= 1000 ? "1km" : `${radiusM}m`;
  return (
    <>
      {/* 위쪽 띠: 영업은 주황, 폐업은 회색. 마커와 같은 모양의 아이콘을 둬 지도와 이어서 읽힌다 */}
      <div
        className={cn(
          "relative flex items-center gap-3 px-5 pt-6 pb-4",
          closed ? "bg-secondary" : "bg-gradient-to-b from-brand-50 to-card",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex size-12 shrink-0 items-center justify-center border-2 border-card shadow-soft",
            closed ? "rounded-xl bg-map-closed-stroke text-white" : "rounded-full bg-primary text-primary-foreground",
          )}
        >
          {closed ? (
            <ClosedStoreIcon />
          ) : store.categoryId ? (
            <span
              aria-hidden="true"
              className="flex size-8 items-center justify-center"
              dangerouslySetInnerHTML={{ __html: categoryIconSvg(store.categoryId, 32, 1.9) }}
            />
          ) : (
            <Store className="size-6" />
          )}
        </span>
        <div className="min-w-0 pr-8">
          {/* 상태·업종 뱃지는 같은 높이(h-6)·줄 높이로 맞춰 글자가 뱃지 가운데에 오게 한다 (SCRUM-372) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                BADGE,
                "gap-1",
                closed ? "bg-map-closed-light text-ink-700" : "bg-success-soft text-success-700",
              )}
            >
              <span
                aria-hidden="true"
                className={cn("size-1.5 rounded-full", closed ? "bg-map-closed-stroke" : "bg-success-500")}
              />
              {closed ? "1년 안에 폐업" : "영업 중"}
            </span>
            <span
              className={cn(
                BADGE,
                closed ? "border border-border bg-card text-ink-600" : "bg-primary-soft text-primary",
              )}
            >
              {store.categoryLabel}
            </span>
          </div>
          <DialogTitle className="mt-1 text-xl leading-tight font-extrabold break-keep text-foreground">
            {store.name}
          </DialogTitle>
        </div>
      </div>

      <div className="space-y-4 px-5 pt-2 pb-5">
        <DialogDescription className="text-sm leading-relaxed text-ink-600">
          {closed
            ? "최근 1년 안에 이 자리의 가게가 문을 닫았어요."
            : store.openedWithin1y
              ? "최근 1년 안에 문을 연 가게예요."
              : store.licenseYear === null
                ? "영업 중인 가게예요."
                : `${store.licenseYear}년부터 이 자리에서 영업하고 있어요.`}
        </DialogDescription>

        <StoreFacts store={store} radiusLabel={radiusLabel} stationLine={stationLine} />

        <p className="flex items-start gap-1.5 text-xs leading-relaxed text-ink-400">
          <Lock className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          서울시 인허가 공개 정보만 보여 줘요. 폐업 가게는 상호의 한 글자를 가려서 보여 줘요.
        </p>

        <div className="flex flex-col gap-2">
          {onCenterHere && (
            <button
              type="button"
              onClick={() => onCenterHere(store)}
              className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Crosshair className="size-4" aria-hidden="true" />이 자리 중심으로 상권 보기
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-11 w-full items-center justify-center gap-1 rounded-2xl text-sm font-bold text-ink-500 transition-colors hover:bg-secondary"
          >
            <MapPin className="size-4" aria-hidden="true" />
            지도로 돌아가기
          </button>
        </div>
      </div>
    </>
  );
}

/** 창이 열린 매장의 지하철역 줄. 매장이 바뀌면 이전 결과를 버리고 새로 부른다 */
function useNearestStationLine(store: StoreInfo): StationLine | null {
  const [result, setResult] = useState<{ id: string; line: StationLine | null } | null>(null);
  const point = stationQueryPoint(store);
  const id = store.id;
  const lat = point?.lat;
  const lng = point?.lng;
  useEffect(() => {
    if (lat === undefined || lng === undefined) return;
    const controller = new AbortController();
    void loadNearestStationLine({ lat, lng }, { signal: controller.signal }).then((line) => {
      if (!controller.signal.aborted) setResult({ id, line });
    });
    return () => controller.abort();
  }, [id, lat, lng]);
  return point && result?.id === id ? result.line : null;
}

/**
 * 매장 정보 창의 항목 묶음. 영업 매장은 가까운 지하철역 줄이 맨 위(전체 폭)에 오고,
 * 그 아래에 관심 상권 핀에서 / 반경 / 인허가 / 개업 시기 4개 항목이 이어진다(SCRUM-375).
 * 폐업 매장은 역 줄 없이 핀에서 / 반경 / 폐업일만 보인다.
 */
export function StoreFacts({
  store,
  radiusLabel,
  stationLine,
}: {
  store: StoreInfo;
  radiusLabel: string;
  stationLine: StationLine | null;
}) {
  const closed = store.status === "closed_1y";
  return (
    <dl className="grid grid-cols-2 gap-2">
      {!closed && stationLine && (
        <div className="col-span-2 flex min-w-0 items-center gap-2 rounded-2xl bg-secondary px-3.5 py-3">
          <TrainFront className="size-4 shrink-0 text-ink-500" aria-hidden="true" />
          <dt className="sr-only">가까운 지하철역</dt>
          <dd className="flex min-w-0 items-baseline gap-1 text-[15px] font-extrabold text-foreground">
            <span className="truncate">{stationLine.label}</span>
            <span className="shrink-0 tabular-nums">· {stationLine.detail}</span>
          </dd>
        </div>
      )}
      <Fact label="관심 상권 핀에서">
        <span className="tabular-nums">{store.distM.toLocaleString("ko-KR")}m</span>
      </Fact>
      <Fact label={`반경 ${radiusLabel}`}>{store.inside ? "안쪽" : "바깥"}</Fact>
      {closed && store.closedOn && (
        <Fact label="폐업일">
          <span className="tabular-nums">{store.closedOn}</span>
        </Fact>
      )}
      {!closed && (
        <>
          <Fact label="인허가">
            <span className="tabular-nums">{store.licenseYear === null ? "자료 없음" : `${store.licenseYear}년`}</span>
          </Fact>
          <Fact label="개업 시기">
            {store.openedWithin1y ? (
              <span className="inline-flex items-center gap-1 text-success-700">
                <Sparkles className="size-3.5" aria-hidden="true" />
                1년 이내
              </span>
            ) : (
              "1년 넘음"
            )}
          </Fact>
        </>
      )}
    </dl>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-secondary px-3.5 py-3">
      <dt className="text-xs font-bold text-ink-500">{label}</dt>
      <dd className="mt-0.5 text-[15px] font-extrabold text-foreground">{children}</dd>
    </div>
  );
}

/** 문 닫은 가게 그림. 지도 폐업 마커(lib/store-markers)와 같은 모양이다 */
function ClosedStoreIcon() {
  return (
    <svg
      className="size-6"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 9l2-5h16l2 5" />
      <path d="M4 9v11h16V9" />
      <path d="M9.5 12.5l5 5M14.5 12.5l-5 5" />
    </svg>
  );
}
