"use client";

import { CircleDashed, MapPin, UtensilsCrossed } from "lucide-react";
import { useRef, useState } from "react";

import { MascotSpinner } from "@/components/mascot";
import {
  AreaSearchStep,
  CATEGORY_CHIP_FILL,
  CATEGORY_CHIP_OFF_SHEET,
  CATEGORY_CHIP_ON_SHEET,
  CHIP,
  CHIP_OFF,
  CHIP_ON,
  radiusLabel,
  SHEET_ZOOM,
  STEP_MOTION,
  type LocatedArea,
} from "@/components/screens/entry-modal";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import {
  isPlaceDraftChanged,
  placeDraftFrom,
  selectionFromPlaceDraft,
  type PlaceDraft,
} from "@/lib/diagnosis-place-draft";
import { OUTSIDE_REGION_MESSAGE, resolvePickedArea } from "@/lib/map-region";
import { CATEGORIES, INITIAL_PIN, RADIUS_OPTIONS } from "@/lib/mock/startup/data";
import type { Category, Neighborhood, Point, RadiusM } from "@/lib/mock/startup/types";
import { cn } from "@/lib/utils";

type PlaceTab = "neighborhood" | "radius" | "category";

const TABS: { id: PlaceTab; label: string }[] = [
  { id: "neighborhood", label: "상권 선택" },
  { id: "radius", label: "분석 범위" },
  { id: "category", label: "업종 선택" },
];

type CurrentSelection = {
  neighborhood: Neighborhood;
  pinCenter: Point;
  radiusM: RadiusM;
  category: Category;
  categories: readonly Category[];
};

type DiagnosisPlaceSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: CurrentSelection;
  /** 지도를 거치지 않고 진단으로 와서 처음 고르는지. 바꾼 값이 없어도(기본 상권·업종 그대로) 적용할 수 있다 */
  firstPick?: boolean;
  /** `적용`을 눌렀을 때. 공통 선택값(applySelection)에 넘길 값을 준다 */
  onApply: (selection: ReturnType<typeof selectionFromPlaceDraft>) => void;
};

/**
 * 진단 입력의 `변경` 창. 상권 지도로 돌아가지 않고 이 창에서 상권·분석 범위·업종을 바꾼다.
 * 모양과 상권 검색은 상권 지도 하단 창(entry-modal)의 것을 그대로 쓰되, 지도로 가지 않도록 `지도에서 선택`은 뺀다. 휴대폰 폭은 아래에서 올라오는 창, 넓은 화면은 가운데 창.
 * 바꾼 값은 `적용`을 눌러야 반영되고, 닫으면 버린다.
 */
export function DiagnosisPlaceSheet({
  open,
  onOpenChange,
  current,
  firstPick = false,
  onApply,
}: DiagnosisPlaceSheetProps) {
  const [tab, setTab] = useState<PlaceTab>("neighborhood");
  const [draft, setDraft] = useState<PlaceDraft>(() => placeDraftFrom(current));
  const [resolving, setResolving] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  // 늦게 온 위치 확인(A04) 응답이 그 뒤에 고른 값을 덮어쓰지 않게 마지막 요청만 쓴다
  const request = useRef(0);

  // 창을 열 때마다 지금 선택값에서 다시 시작한다
  const [seenOpen, setSeenOpen] = useState(open);
  if (seenOpen !== open) {
    setSeenOpen(open);
    if (open) {
      setDraft(placeDraftFrom(current));
      setTab("neighborhood");
      setResolving(false);
      setLocateError(null);
    }
  }

  function close(next: boolean) {
    if (!next) request.current += 1;
    onOpenChange(next);
  }

  function selectArea(area: Neighborhood) {
    request.current += 1;
    setResolving(false);
    setLocateError(null);
    setDraft((previous) => ({ ...previous, neighborhood: area, pin: INITIAL_PIN }));
  }

  function locate({ neighborhood, pin, address, label, coords }: LocatedArea) {
    const id = ++request.current;
    setResolving(true);
    setLocateError(null);
    void resolvePickedArea(neighborhood, pin, { address, label, coords }).then((result) => {
      if (id !== request.current) return;
      setResolving(false);
      if (result.kind === "outside") {
        setLocateError(OUTSIDE_REGION_MESSAGE);
        return;
      }
      setDraft((previous) => ({ ...previous, neighborhood: result.neighborhood, pin }));
    });
  }

  const changed = firstPick || isPlaceDraftChanged(draft, current);
  const summary: { id: PlaceTab; icon: typeof MapPin; term: string; value: string }[] = [
    {
      id: "neighborhood",
      icon: MapPin,
      term: "위치",
      value: `${draft.neighborhood.gu.replace(/구$/, "")} ${draft.neighborhood.shortName}`,
    },
    { id: "radius", icon: CircleDashed, term: "반경", value: radiusLabel(draft.radiusM) },
    { id: "category", icon: UtensilsCrossed, term: "업종", value: draft.category.label },
  ];

  return (
    <Sheet open={open} onOpenChange={close}>
      <SheetContent side="adaptive" className="gap-0 overflow-hidden p-0">
        <div className="shrink-0 space-y-2 px-4 pt-4 pb-2">
          <div className="pr-10">
            <SheetTitle className="text-lg font-extrabold">{firstPick ? "상권·업종 고르기" : "조건 변경"}</SheetTitle>
            <SheetDescription className="text-xs text-ink-500">
              {firstPick
                ? "진단할 상권과 업종을 골라 주세요. 지도로 가지 않고 여기서 바로 골라요."
                : "진단할 상권·분석 범위·업종을 바꿔요. 적용을 눌러야 반영돼요."}
            </SheetDescription>
          </div>
          <div role="tablist" aria-label="바꿀 조건" className="flex gap-1 rounded-full bg-field p-1">
            {TABS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  type="button"
                  role="tab"
                  id={`place-tab-${item.id}`}
                  aria-selected={active}
                  aria-controls={`place-panel-${item.id}`}
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={cn(
                    "h-10 min-w-0 flex-1 truncate rounded-full text-sm font-bold transition-colors duration-200",
                    active ? "bg-card text-primary shadow-sm" : "text-ink-500 hover:text-foreground",
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <dl
            aria-label="고른 조건"
            className="grid grid-cols-3 divide-x divide-border rounded-2xl border border-border bg-card py-1.5"
          >
            {summary.map(({ id, icon: Icon, term, value }) => (
              <div key={id} className="flex min-w-0 items-center gap-1.5 px-2.5">
                <Icon
                  className={cn("size-4 shrink-0", tab === id ? "text-primary" : "text-ink-400")}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <dt className="text-[10px] leading-tight text-ink-500">{term}</dt>
                  <dd className="truncate text-[13px] leading-tight font-bold text-foreground">{value}</dd>
                </div>
              </div>
            ))}
          </dl>
        </div>

        {/* 상권 지도 하단 창과 같은 비율로 줄인다. 칩 크기는 이 비율을 전제로 정해져 있다 */}
        <div className={cn("min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-3", SHEET_ZOOM)}>
          <div
            role="tabpanel"
            id={`place-panel-${tab}`}
            aria-labelledby={`place-tab-${tab}`}
            key={tab}
            className={cn("space-y-2", STEP_MOTION)}
          >
            {tab === "neighborhood" && (
              <>
                <AreaSearchStep
                  selected={draft.neighborhood}
                  onSelect={selectArea}
                  onLocate={locate}
                  picking={false}
                  onPickingChange={() => {}}
                  mapPick={false}
                />
                {resolving && (
                  <p role="status" className="flex items-center gap-1.5 text-sm text-ink-500">
                    <MascotSpinner motion="tilt" />
                    고른 위치를 확인하고 있어요…
                  </p>
                )}
                {locateError && (
                  <p role="alert" className="text-sm text-destructive">
                    {locateError}
                  </p>
                )}
              </>
            )}

            {tab === "radius" && (
              <>
                <p className="text-xs text-ink-500">관심 상권 핀을 중심으로 이 거리 안의 매장을 봐요.</p>
                <div className="grid grid-cols-4 gap-2 sheet:gap-1.5">
                  {RADIUS_OPTIONS.map((option) => {
                    const on = draft.radiusM === option.value;
                    return (
                      <button
                        type="button"
                        aria-pressed={on}
                        key={option.value}
                        onClick={() => setDraft((previous) => ({ ...previous, radiusM: option.value }))}
                        className={cn(
                          CHIP,
                          CATEGORY_CHIP_FILL,
                          "px-0 tabular-nums",
                          on ? cn(CHIP_ON, CATEGORY_CHIP_ON_SHEET) : cn(CHIP_OFF, CATEGORY_CHIP_OFF_SHEET),
                        )}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-ink-400">반경은 상권 분석에 쓰고, 생존·손익 진단 계산에는 쓰지 않아요.</p>
              </>
            )}

            {tab === "category" && (
              <>
                <p className="text-xs text-ink-500">진단할 업종 1개를 골라 주세요.</p>
                <div className="flex flex-wrap gap-2 sheet:grid sheet:grid-cols-4 sheet:gap-1.5">
                  {CATEGORIES.map((category) => {
                    const on = draft.category.id === category.id;
                    return (
                      <button
                        type="button"
                        aria-pressed={on}
                        key={category.id}
                        onClick={() => setDraft((previous) => ({ ...previous, category }))}
                        className={cn(
                          CHIP,
                          CATEGORY_CHIP_FILL,
                          on ? cn(CHIP_ON, CATEGORY_CHIP_ON_SHEET) : cn(CHIP_OFF, CATEGORY_CHIP_OFF_SHEET),
                        )}
                      >
                        {category.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="shrink-0 border-t border-border px-4 pt-3 pb-[max(1rem,var(--safe-bottom))]">
          <button
            type="button"
            disabled={!changed || resolving}
            onClick={() => {
              onApply(selectionFromPlaceDraft(draft, current));
              close(false);
            }}
            className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-ink-400"
          >
            {changed ? "적용" : "바꾼 조건이 없어요"}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
