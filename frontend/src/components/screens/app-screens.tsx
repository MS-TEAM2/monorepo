"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Calculator, ChevronLeft, CircleAlert, ClipboardList, Eye, TriangleAlert } from "lucide-react";

import { CoachMarks } from "@/components/coach/coach-marks";
import { notify } from "@/components/feedback/toast";
import { useRequireLogin } from "@/components/auth/login-required";
import { ErrorNotice } from "@/components/feedback/error-notice";
import { ContractView } from "@/components/screens/contract-view";
import { DiagnosisInputSummary } from "@/components/screens/diagnosis-input-summary";
import { DiagnosisInputView } from "@/components/screens/diagnosis-input-view";
import { DiagnosisPlaceSheet } from "@/components/screens/diagnosis-place-sheet";
import { DiagnosisLoading } from "@/components/screens/diagnosis-loading";
import { DiagnosisReportEmpty } from "@/components/screens/diagnosis-report-empty";
import { DiagnosisProgress, PROGRESS_STEP_MS } from "@/components/screens/diagnosis-progress";
import { DiagnosisDeleteButton } from "@/components/screens/diagnosis-delete";
import { DiagnosisReportView } from "@/components/screens/diagnosis-report-view";
import { EntryModal, type StepId } from "@/components/screens/entry-modal";
import { ExploreMapView } from "@/components/screens/explore-map-view";
import type { FlyTo, MyLocation } from "@/components/screens/naver-map-layer";
import { GuideView } from "@/components/screens/guide-view";
import { DiagnosisGuestIntro } from "@/components/screens/diagnosis-guest-intro";
import { PageShell } from "@/components/screens/page-shell";
import { useStartup } from "@/components/screens/startup-provider";
import { useFromRecords } from "@/components/screens/use-from-records";
import { useGoScreen } from "@/components/screens/use-go-screen";
import { useRentSimulation } from "@/components/screens/use-rent-simulation";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogIcon,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ERROR_COPY, toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import { buildDiagnosisPreview } from "@/lib/diagnosis-preview";
import { diagnosisInputSummary } from "@/lib/diagnosis-summary";
import {
  collapsesPanel,
  DEFAULT_RADIUS_M,
  EMPTY_DRAFT,
  isCompleteDraft,
  mapLayers,
  opensSummary,
  type AreaBasis,
  type EntryDraft,
} from "@/lib/entry-draft";
import { clearExploreResume, parseExploreResume, readExploreResumeRaw, saveExploreResume } from "@/lib/explore-resume";
import { APP_MODE_ATTRIBUTE, MAP_HOME_EVENT } from "@/lib/app-mode";
import { locateCurrent, locateMessage } from "@/lib/current-location";
import { defaultStartLocation } from "@/lib/sample-location";
import {
  fallbackPinAddress,
  lookupRegion,
  OUTSIDE_REGION_MESSAGE,
  resolvePickedArea,
  toPinCoords,
} from "@/lib/map-region";
import { calcLoss } from "@/lib/mock/startup/calc";
import { mapPointToLatLng } from "@/lib/mock/startup/geo";
import type { FormState, Neighborhood, Point } from "@/lib/mock/startup/types";
import {
  accountSyncEnabled,
  checklistSync,
  loadAccountChecklistRecord,
  sameChecklistRecord,
} from "@/lib/checklist/account";
import { loadChecklistRecord, type ChecklistRecord } from "@/lib/checklist/progress";
import { allowDiagnosisLink } from "@/lib/contract-upload";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";
import { contractHref, guideHref, isCategoryId, parseGuideQuery, parseReportQuery, reportHref } from "@/lib/routes";
import { getSessionVersion } from "@/lib/session";
import { useSessionStatus, useSessionVersion } from "@/lib/use-session";

const noSubscribe = () => () => {};

/**
 * S02·S03 상권 지도. 왼쪽 위에 시작 선택 패널을 늘 띄운다.
 * 관심 상권까지 고르면 패널에서 바꾸는 값을 바로 StartupProvider 에 반영해 매장을 그린다(SCRUM-219).
 * `분석하기`하면 왼쪽 아래 상권 요약까지 보여 준다. 패널과 요약 창은 한쪽을 펼치면 다른 쪽을 접는다.
 */
export function ExploreScreen() {
  const go = useGoScreen();
  const { openLogin } = useRequireLogin();
  const pathname = usePathname();
  const s = useStartup();
  const session = useSessionStatus();

  const applied: EntryDraft | null = s.hasSelection
    ? {
        neighborhood: s.neighborhood,
        categories: s.categories,
        radiusM: s.radiusM,
        areaBasis: "radius",
        pin: s.pinCenter,
      }
    : null;
  // 관심 상권을 고르기 전에 바꾼 업종·반경만 여기에 둔다. 관심 상권이 정해지면 바로 반영하고 비운다
  const [edited, setEdited] = useState<EntryDraft | null>(null);
  // 분석 범위 기준(반경·행정동)은 지도 화면 안에서만 쓴다. 공통 선택값(StartupProvider)에는 넣지 않는다
  const [areaBasis, setAreaBasis] = useState<AreaBasis>("radius");
  const draft: EntryDraft = { ...(edited ?? applied ?? EMPTY_DRAFT), areaBasis };
  const [analyzed, setAnalyzed] = useState(false);
  // 로그인하러 가기 전에 남긴 분석 상태. 선택값(위치·반경·업종)이 되살아나면 한 번 반영하고 지운다
  const resumeRaw = useSyncExternalStore(
    noSubscribe,
    () => readExploreResumeRaw(),
    () => null,
  );
  const [resumeDone, setResumeDone] = useState(false);
  const [picking, setPicking] = useState(false);
  // 처음 반영하기 전에 업종·반경을 직접 골랐는지. 관심 상권까지 셋 다 고르면 패널을 접는다
  const [touched, setTouched] = useState({ category: false, radius: false });
  const [collapseKey, setCollapseKey] = useState(0);
  // 분석하기를 누를 때마다 바뀌어 상권 요약 창을 다시 펼친다
  const [summaryKey, setSummaryKey] = useState(0);
  if (!resumeDone && resumeRaw !== null && s.hasSelection) {
    setResumeDone(true);
    const resume = parseExploreResume(resumeRaw);
    if (resume) {
      setAreaBasis(resume.areaBasis);
      if (resume.analyzed) {
        setAnalyzed(true);
        setSummaryKey((n) => n + 1);
      }
    }
  }
  useEffect(() => {
    if (resumeDone) clearExploreResume();
  }, [resumeDone]);
  // 조건 패널을 펼칠 때마다 바뀌어 상권 요약 창을 접는다
  const [summaryFoldKey, setSummaryFoldKey] = useState(0);
  // 초기화하면 패널을 새로 그려 처음처럼 펼친다
  const [panelKey, setPanelKey] = useState(0);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  // GPS 버튼·추천 상권·검색으로 고른 위치. 바뀌면 지도가 그곳으로 부드럽게 옮겨 간다
  const [flyTo, setFlyTo] = useState<FlyTo | null>(null);
  // GPS 버튼으로 찾은 내 위치. 지도에 깜빡이는 파란 점으로 보여 준다(누를 때마다 key 가 바뀌어 다시 깜빡인다)
  const [myLocation, setMyLocation] = useState<MyLocation | null>(null);
  // `지도에서 선택`으로 조건을 비운 뒤에도 보던 동의 지도를 그대로 둔다
  const [viewNeighborhood, setViewNeighborhood] = useState<Neighborhood | null>(null);
  const layers = mapLayers({ applied: applied !== null, analyzed });
  // 앱: 분석 결과를 그릴 자리. 하단 분석창이 결과 화면으로 넘어가 있을 때만 있다 (SCRUM-238 비교안)
  const [resultSlot, setResultSlot] = useState<HTMLElement | null>(null);
  // 지도는 반영한 동을 그린다. 반영 전이면 보던 동(없으면 기본 동)의 바탕 지도만 보인다
  const shownNeighborhood = applied?.neighborhood ?? viewNeighborhood ?? s.neighborhood;

  function commit(next: EntryDraft): boolean {
    if (!isCompleteDraft(next)) return false;
    s.applySelection({
      neighborhood: next.neighborhood,
      categories: next.categories,
      radiusM: next.radiusM,
      pinCenter: next.pin,
    });
    setEdited(null);
    return true;
  }

  function change(patch: Partial<EntryDraft>, step: StepId) {
    const next = { ...draft, ...patch };
    if (patch.areaBasis) setAreaBasis(patch.areaBasis);
    const nextTouched = {
      category: touched.category || step === "category",
      radius: touched.radius || step === "radius",
    };
    setTouched(nextTouched);
    // 관심 상권이 정해져 있으면 적용을 누르지 않아도 바로 지도·요약에 반영한다 (SCRUM-219)
    if (!commit(next)) {
      setEdited(next);
      return;
    }
    // 처음엔 세 항목을 모두 고르면 패널을 접어 지도를 보여 준다
    const action = applied === null && nextTouched.category && nextTouched.radius ? "auto-apply" : "change";
    if (collapsesPanel(action)) setCollapseKey((n) => n + 1);
  }

  // A04 응답은 늦게 온다. 그사이 바뀐 조건을 덮어쓰지 않도록 가장 최근 change 로 반영하고, 마지막 요청만 쓴다
  const changeRef = useRef(change);
  useEffect(() => {
    changeRef.current = change;
  });
  const regionRequest = useRef(0);

  /**
   * 누른 위치의 행정동을 A04 로 찾아 관심 상권 이름으로 삼고 그 자리로 핀을 옮긴다 (SCRUM-219).
   * 매장·요약은 지금 보던 예시 동 데이터를 그대로 쓴다. 서울 밖이면 옮기지 않고 안내한다.
   * A04 를 부르지 못하면 이름은 그대로 두고 핀만 옮긴다.
   */
  function placeAt(
    base: Neighborhood,
    pin: Point,
    {
      address,
      label,
      coords,
      onPlaced,
    }: {
      address?: string;
      label?: string;
      coords?: { lat: number; lng: number };
      onPlaced?: (neighborhood: Neighborhood) => void;
    } = {},
  ) {
    const request = ++regionRequest.current;
    setLocateError(null);
    void resolvePickedArea(base, pin, { address, label, coords }).then((result) => {
      if (request !== regionRequest.current) return;
      if (result.kind === "outside") {
        setLocateError(OUTSIDE_REGION_MESSAGE);
        return;
      }
      changeRef.current({ neighborhood: result.neighborhood, pin }, "neighborhood");
      // 핀을 옮기는 그리기와 같은 때에 알려야 지도가 순간 이동하지 않고 움직여 옮겨 간다
      onPlaced?.(result.neighborhood);
    });
  }

  /**
   * 추천 상권·검색으로 고른 핀으로 지도를 부드럽게 옮긴다. 같은 곳을 다시 골라도 옮긴다.
   * 행정동 기준이면 배율은 두고, 동이 바뀐 때는 지도 쪽이 새 경계에 맞춘다
   */
  function flyToPin(neighborhood: Neighborhood, pin: Point, basis: AreaBasis) {
    const { lat, lng } = mapPointToLatLng(pin, neighborhood);
    setFlyTo((prev) => ({ key: (prev?.key ?? 0) + 1, lat, lng, fit: basis === "dong" ? "keep" : "radius" }));
  }

  /** 지금 지도에 보이는 동에서 누른 위치를 관심 상권으로 삼는다 */
  function pickOnMap(point: Point) {
    setPicking(false);
    placeAt(shownNeighborhood, point);
  }

  /**
   * `지도에서 선택`을 누르면 반영돼 있던 관심 상권을 빼고 지도를 비운다(핀·반경·매장·요약 없음, SCRUM-219).
   * 업종·반경은 남겨 두어 위치를 누르면 그 조건으로 바로 다시 그린다
   */
  function changePicking(next: boolean) {
    setPicking(next);
    if (!next || applied === null) return;
    setViewNeighborhood(applied.neighborhood);
    s.clearSelection();
    setEdited({ ...EMPTY_DRAFT, categories: applied.categories, radiusM: applied.radiusM });
    setAnalyzed(false);
  }

  function onMapClick(point: Point) {
    // `지도에서 선택`을 누른 동안에만 누른 곳을 고른다. 그 밖에는 지도를 눌러도 반경이 옮겨지지 않는다
    // (길게 눌러 고르는 것은 onLongPress 가 따로 처리한다)
    if (picking) pickOnMap(point);
  }

  // 위치 응답은 권한을 묻는 동안 늦게 온다. 그사이 저장된 선택이 되살아났거나
  // 사용자가 패널·지도를 먼저 건드렸으면(값을 바꿨거나 지도에서 고르는 중) 덮어쓰지 않는다
  const userActed = edited !== null || picking;
  const latest = useRef({ skip: s.hasSelection || userActed, applySelection: s.applySelection });
  useEffect(() => {
    latest.current = { skip: s.hasSelection || userActed, applySelection: s.applySelection };
  });

  // 첫 진입에 고른 조건이 없으면 현재 위치와 기본 반경으로 지도를 보여 준다 (SCRUM-219).
  // 앱은 위치를 못 얻거나 서울 밖이어도 빈 지도 대신 공덕동으로 띄운다 (SCRUM-407). 웹은 패널에서 고르게 둔다
  useEffect(() => {
    if (latest.current.skip) return;
    // 앱 모양(`<html data-app>`: 앱 웹뷰·휴대폰 폭·개발 서버 ?app 미리보기)일 때만 기본값을 쓴다
    const fallbackToDefault = document.documentElement.hasAttribute(APP_MODE_ATTRIBUTE);
    let cancelled = false;
    const stale = () => cancelled || latest.current.skip;
    const applyAt = (
      target: { neighborhood: Neighborhood; pin: Point; coords: { lat: number; lng: number } },
      found: Neighborhood | null,
    ) =>
      latest.current.applySelection({
        neighborhood: found ?? {
          ...target.neighborhood,
          pinAddress: fallbackPinAddress(target.neighborhood),
          ...toPinCoords(target.coords),
        },
        categories: [],
        radiusM: DEFAULT_RADIUS_M,
        pinCenter: target.pin,
      });
    void locateCurrent().then((result) => {
      if (stale()) return;
      if (result.kind !== "found") {
        if (fallbackToDefault) applyAt(defaultStartLocation(), null);
        return;
      }
      // 관심 상권 이름은 A04 로 찾은 행정동으로 보여 준다. 찾지 못하면 가까운 예시 동 이름을 쓴다
      return lookupRegion(result.neighborhood, result.pin, { coords: result.coords }).then((region) => {
        if (stale()) return;
        if (region.kind === "outside") {
          if (fallbackToDefault) applyAt(defaultStartLocation(), null);
          return;
        }
        const found = region.kind === "found" ? region.neighborhood : null;
        applyAt(result, found);
        // 가장 가까운 예시 동이 처음 보던 동이면 핀만 옮겨 가므로, 지도도 현재 위치로 옮긴다
        const { lat, lng } = mapPointToLatLng(result.pin, found ?? result.neighborhood);
        setFlyTo((prev) => ({ key: (prev?.key ?? 0) + 1, lat, lng, fit: "radius" }));
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** 관심 상권·업종·반경을 처음 상태로 되돌리고 핀·반경·매장·요약을 지운다. 조건 패널도 새로 그린다 */
  function resetAll() {
    // 아직 오지 않은 A04 응답이 초기화한 지도에 다시 핀을 꽂지 않게 한다
    regionRequest.current += 1;
    s.clearSelection();
    setEdited(null);
    setAnalyzed(false);
    setPicking(false);
    setTouched({ category: false, radius: false });
    setAreaBasis("radius");
    setViewNeighborhood(null);
    setPanelKey((n) => n + 1);
  }

  // 앱 위 왼쪽 로고: 조건은 두고 열린 분석창만 접어 지도 처음 화면을 보여 준다 (SCRUM-238)
  useEffect(() => {
    const onHome = () => {
      setPicking(false);
      setCollapseKey((n) => n + 1);
    };
    window.addEventListener(MAP_HOME_EVENT, onHome);
    return () => window.removeEventListener(MAP_HOME_EVENT, onHome);
  }, []);

  /**
   * 지도 오른쪽 아래 GPS 버튼 (웹·앱 같다). 기기 위치를 받아 지도를 그 자리로 부드럽게 옮기고, 파란 점을 깜빡여 알린다.
   * 지금 업종·반경은 두고 관심 상권도 그 자리로 바꾼다. 예시 상권에서 멀어도 같다 (SCRUM-406). 서울 밖이면 안내만 한다.
   */
  function locateOnMap() {
    setLocating(true);
    setLocateError(null);
    setPicking(false);
    void locateCurrent().then((result) => {
      setLocating(false);
      if (result.kind === "failed" || result.kind === "unsupported") {
        setLocateError(locateMessage(result.kind));
        return;
      }
      const { lat, lng } = result.coords;
      const fly = () => {
        setFlyTo((prev) => ({ key: (prev?.key ?? 0) + 1, lat, lng }));
        setMyLocation((prev) => ({
          key: (prev?.key ?? 0) + 1,
          lat,
          lng,
          point: result.pin,
        }));
      };
      // 동이 바뀌면 지도가 바로 옮겨 가지 않고, 같은 그리기에서 바뀐 flyTo 로 부드럽게 날아간다
      placeAt(result.neighborhood, result.pin, { coords: result.coords, onPlaced: fly });
    });
  }

  return (
    // 앱(웹뷰)에서는 지도가 화면 전체를 채운다 (SCRUM-238).
    // group/explore: 분석창을 펼친 동안 현위치 버튼을 숨기는 데 쓴다
    <main className="group/explore relative flex-1 app:fixed app:inset-x-0 app:top-0 app:bottom-0">
      <ExploreMapView
        neighborhood={shownNeighborhood}
        category={s.category}
        categories={s.categories}
        radiusM={s.radiusM}
        pinCenter={s.pinCenter}
        onMovePin={onMapClick}
        // 지도를 길게 누르면 언제든 그 자리를 관심 상권으로 고른다 (specs/area-map R2)
        onLongPress={pickOnMap}
        onReset={resetAll}
        layers={layers}
        pinMovable={picking}
        picking={picking}
        onLocate={locateOnMap}
        locating={locating}
        locateError={locateError}
        onDismissLocateError={() => setLocateError(null)}
        flyTo={flyTo}
        myLocation={myLocation}
        // 상권 요약에서 보고 있던 업종으로 진단·계약서를 채운다 (업종을 여러 개 골랐을 때 SCRUM-212)
        onGoDiagnose={(category) => {
          s.setCategory(category);
          go("diagnose");
        }}
        onGoContract={(category) => {
          s.setCategory(category);
          go("contract");
        }}
        dongLocked={session !== "logged_in"}
        // 선택값은 StartupProvider 가 탭 저장소에 두므로 지금 화면 주소만 기억하면 된다
        onLogin={() => {
          // 로그인하고 돌아오면 지금 보던 기준(행정동 등)과 분석 결과를 그대로 다시 펼친다
          saveExploreResume({ areaBasis, analyzed });
          openLogin(pathname);
        }}
        summaryKey={summaryKey}
        summaryFoldKey={summaryFoldKey}
        // 요약 창을 펼치면 조건 패널을 접어 겹치지 않게 한다
        onSummaryExpand={() => setCollapseKey((n) => n + 1)}
        resultSlot={resultSlot}
        area={areaBasis}
      />
      <EntryModal
        key={panelKey}
        draft={draft}
        onChange={(patch, step) => {
          change(patch, step);
          if (patch.neighborhood && patch.pin) flyToPin(patch.neighborhood, patch.pin, patch.areaBasis ?? areaBasis);
        }}
        onAnalyze={() => {
          if (!commit(draft)) return;
          setAnalyzed(true);
          // 분석 결과 창과 겹치지 않게 조건 패널을 접는다. `조건 변경`으로 다시 펼친다
          if (collapsesPanel("analyze")) setCollapseKey((n) => n + 1);
          if (opensSummary("analyze")) setSummaryKey((n) => n + 1);
        }}
        applied={applied !== null}
        picking={picking}
        onPickingChange={changePicking}
        onLocate={(location) =>
          placeAt(location.neighborhood, location.pin, {
            address: location.address,
            label: location.label,
            coords: location.coords,
            onPlaced: (neighborhood) => flyToPin(neighborhood, location.pin, areaBasis),
          })
        }
        collapseKey={collapseKey}
        // 조건 패널을 펼치면 분석 결과 창을 접는다 (SCRUM-219)
        onExpand={() => setSummaryFoldKey((n) => n + 1)}
        // 앱에서는 초기화를 펼친 조건 카드 안에 둔다 (SCRUM-238)
        onReset={resetAll}
        // 앱: 분석하기를 누르면 같은 창이 오른쪽으로 넘어가며 분석 결과를 보여 준다 (SCRUM-238 비교안)
        resultsKey={summaryKey}
        hasResults={layers.summary}
        resultSlotRef={setResultSlot}
        dongLocked={session !== "logged_in"}
      />
      <CoachMarks page="explore" />
    </main>
  );
}

/**
 * S04 진단 입력. 로그아웃 상태에서는 로그인 안내와 결과 미리보기 안내를 먼저 보여 준다 (SCRUM-352).
 * 정적 HTML 은 로그아웃 상태로 그려지므로 로그인한 사용자도 잠깐 안내가 보였다가 입력 화면으로 바뀐다.
 */
export function DiagnosisInputScreen() {
  const guest = useSessionStatus() !== "logged_in";
  const { navigate } = useRequireLogin();
  if (guest) {
    return (
      <PageShell>
        <CoachMarks page="diagnose" />
        <DiagnosisGuestIntro onPreview={() => navigate(DIAGNOSIS_PREVIEW_PATH)} />
      </PageShell>
    );
  }
  return <DiagnosisInputForm />;
}

/** 진단하기를 누르면 진행 화면을 보여 준 뒤 결과로 이동한다. */
function DiagnosisInputForm() {
  const go = useGoScreen();
  const { navigate } = useRequireLogin();
  const s = useStartup();
  const sessionVersion = useSessionVersion();
  const [isRunning, setIsRunning] = useState(false);
  const [runError, setRunError] = useState<ApiErrorKind | null>(null);
  // 진단하기 직전 최종 확인. 진단한 뒤에는 입력값을 바꿀 수 없다 (SCRUM-247)
  const [confirmOpen, setConfirmOpen] = useState(false);
  // `변경`: 지도로 돌아가지 않고 이 화면에서 상권·분석 범위·업종을 바꾼다
  const [placeOpen, setPlaceOpen] = useState(false);
  const runTimer = useRef<number | null>(null);
  const previousSession = useRef(sessionVersion);

  useEffect(() => {
    if (previousSession.current === sessionVersion) return;
    previousSession.current = sessionVersion;
    if (runTimer.current !== null) window.clearTimeout(runTimer.current);
    runTimer.current = null;
    setIsRunning(false);
    setRunError(null);
    setConfirmOpen(false);
  }, [sessionVersion]);

  useEffect(
    () => () => {
      if (runTimer.current !== null) window.clearTimeout(runTimer.current);
    },
    [],
  );

  // 진단 생성(A09) 응답을 기다린다. 빨리 끝나도 진행 단계는 다 보여 준 뒤 결과로 간다.
  // 실패하면 입력 화면에 남아 오류와 다시 시도를 보여 준다. 예시 수치로 대신 보여 주지 않는다.
  const handleRun = async () => {
    if (isRunning) return;
    const startedSession = getSessionVersion();
    setIsRunning(true);
    setRunError(null);
    const startedAt = Date.now();
    try {
      const applied = await s.runDiagnosis();
      if (!applied || startedSession !== getSessionVersion()) {
        setIsRunning(false);
        return;
      }
    } catch (error) {
      if (startedSession !== getSessionVersion()) {
        setIsRunning(false);
        return;
      }
      setIsRunning(false);
      setRunError(toErrorKind(error));
      return;
    }
    const wait = Math.max(0, PROGRESS_STEP_MS * 4 - (Date.now() - startedAt));
    runTimer.current = window.setTimeout(() => {
      if (startedSession === getSessionVersion()) go("report");
      else setIsRunning(false);
    }, wait);
  };
  const errorCopy = runError ? ERROR_COPY[runError] : null;

  return (
    <PageShell>
      <CoachMarks page="diagnose" />
      {isRunning && <DiagnosisProgress />}
      <AlertDialog open={errorCopy !== null} onOpenChange={(open) => !open && setRunError(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogIcon tone="destructive">
              <CircleAlert />
            </AlertDialogIcon>
            <AlertDialogTitle>진단하지 못했어요</AlertDialogTitle>
            <AlertDialogDescription>
              {errorCopy?.title}. {errorCopy?.description} 입력한 값은 그대로 있어요.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>닫기</AlertDialogCancel>
            {errorCopy?.retryable && <AlertDialogAction onClick={() => void handleRun()}>다시 시도</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        {/* 입력값 요약이 들어가 넓게 둔다. 아주 작은 화면에서만 요약 칸 안에서 스크롤한다 (SCRUM-253) */}
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogIcon>
              <Calculator />
            </AlertDialogIcon>
            <AlertDialogTitle>이 값으로 진단할까요?</AlertDialogTitle>
            <AlertDialogDescription className="flex gap-2 rounded-2xl border border-warning-line bg-warning-soft px-3 py-2 text-left text-[13px] text-warning-700 sm:text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                <b>진단하면 입력값을 바꿀 수 없어요.</b> 다른 값으로 보려면 새로 진단해야 해요.
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <DiagnosisInputSummary
            className="min-h-0 overflow-y-auto"
            groups={diagnosisInputSummary({
              address: s.neighborhood.pinAddress ?? s.neighborhood.addr,
              categoryName: s.category.label,
              form: s.formState,
            })}
          />
          <AlertDialogFooter>
            <AlertDialogCancel>다시 보기</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleRun()}>이대로 진단하기</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <DiagnosisInputView
        neighborhood={s.neighborhood}
        category={s.category}
        radiusM={s.radiusM}
        hasSelection={s.hasSelection}
        formState={s.formState}
        onChangeForm={s.setFormState}
        onBackToMap={() => go("map")}
        onChangePlace={() => setPlaceOpen(true)}
        onPreviewResult={() => navigate(DIAGNOSIS_PREVIEW_PATH)}
        onRunDiagnosis={() => setConfirmOpen(true)}
        isRunning={isRunning}
      />
      <DiagnosisPlaceSheet
        open={placeOpen}
        onOpenChange={setPlaceOpen}
        current={s}
        firstPick={!s.hasSelection}
        onApply={s.applySelection}
      />
    </PageShell>
  );
}

/** 주소의 진단(`/report?id=`)을 여는 중이거나 열지 못했을 때의 안내 */
function DiagnosisOpenNotice({
  errorKind,
  onRetry,
  onLogin,
  onDiagnose,
}: {
  errorKind: ApiErrorKind | null;
  onRetry: () => void;
  onLogin: () => void;
  onDiagnose: () => void;
}) {
  return (
    <div className="mx-auto max-w-xl space-y-3">
      {errorKind === null ? (
        <DiagnosisLoading />
      ) : (
        <>
          <ErrorNotice kind={errorKind} context="이 진단 결과를 열지 못했어요." onRetry={onRetry} onLogin={onLogin} />
          <button
            type="button"
            onClick={onDiagnose}
            className="min-h-11 w-full rounded-2xl border border-input bg-card text-sm font-bold text-ink-600 hover:border-brand-light hover:text-brand"
          >
            진단 입력으로 가기
          </button>
        </>
      )}
    </div>
  );
}

/**
 * S05 진단 결과. 바로 들어오면 현재 입력값으로 먼저 계산한다.
 * 주소에 진단 ID(`?id=`)가 있으면 그 진단을 보여 준다.
 */
export function DiagnosisReportScreen() {
  const go = useGoScreen();
  const { navigate, openLogin } = useRequireLogin();
  const s = useStartup();
  const sessionVersion = useSessionVersion();
  const { report, openDiagnosisById, matchedDiagnosisId, buildCostParams, sliderRentMan } = s;
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => "",
  );
  const requestedId = parseReportQuery(new URLSearchParams(search))?.id ?? null;
  const fromRecords = useFromRecords();
  const router = useRouter();
  // 진단에 쓴 입력값 보기 (읽기 전용, SCRUM-247)
  const [inputsOpen, setInputsOpen] = useState(false);
  // 주소의 진단이 보관한 진단과 다르면(새로고침, 다른 진단, 위치·업종 변경) A11 로 연다
  const idToOpen = requestedId !== null && requestedId !== matchedDiagnosisId ? requestedId : null;
  const [openFailure, setOpenFailure] = useState<{ id: string; sessionVersion: number; kind: ApiErrorKind } | null>(
    null,
  );
  const [openAttempt, setOpenAttempt] = useState(0);
  const failureKind =
    openFailure && openFailure.id === idToOpen && openFailure.sessionVersion === sessionVersion
      ? openFailure.kind
      : null;

  const openRequested = useEffectEvent((id: string, signal: AbortSignal, requestSession: number) => {
    openDiagnosisById(id, signal).catch((error: unknown) => {
      if (!signal.aborted && requestSession === getSessionVersion()) {
        setOpenFailure({ id, sessionVersion: requestSession, kind: toErrorKind(error) });
      }
    });
  });
  useEffect(() => {
    if (idToOpen === null) return;
    const controller = new AbortController();
    openRequested(idToOpen, controller.signal, sessionVersion);
    // 화면을 벗어나거나 다른 ID 로 바뀌면 늦게 온 응답을 반영하지 않는다
    return () => controller.abort();
  }, [idToOpen, openAttempt, sessionVersion]);

  // 월세 슬라이더를 놓으면 A13을 한 번 부른다. 진단 ID는 진단 생성(A09) 응답의 값이다
  const rentSimulation = useRentSimulation(s.diagnosisId);

  // 중도 종료 조건은 결과 화면에서 바꾸므로 손실만 지금 입력값으로 다시 계산한다. 생존확률은 그대로다.
  const loss = useMemo(() => calcLoss(buildCostParams(sliderRentMan)), [buildCostParams, sliderRentMan]);

  // 주소의 진단을 열기 전이나 열지 못했을 때는 보관 중인 다른 결과를 보여 주지 않는다
  if (idToOpen !== null) {
    return (
      <PageShell back={{ fallbackHref: "/diagnose", label: "처음으로" }}>
        <DiagnosisOpenNotice
          errorKind={failureKind}
          onRetry={() => {
            setOpenFailure(null);
            setOpenAttempt((n) => n + 1);
          }}
          onLogin={() => openLogin()}
          onDiagnose={() => go("diagnose")}
        />
      </PageShell>
    );
  }

  // 진단하지 않고 열었으면(새로고침·주소 직접 입력) 기본 위치의 0만원 손익을 보여 주지 않고 지도에서 시작하게 한다 (SCRUM-361).
  // 진단하거나 보관한 진단을 열면 diagnosedForm 이 채워진다
  if (!report || s.diagnosedForm === null) {
    return (
      <PageShell back={{ fallbackHref: "/diagnose", label: "처음으로" }}>
        <DiagnosisReportEmpty onPickOnMap={() => go("map")} />
      </PageShell>
    );
  }

  // 기록 목록에서 연 진단이면 오른쪽 위에 휴지통을 둔다. 지우면 진단 전체 목록으로 돌아가고 화면 상태의 진단을 비운다
  const deletableId = fromRecords && requestedId !== null && requestedId === matchedDiagnosisId ? requestedId : null;
  const deleteAction = deletableId && (
    <DiagnosisDeleteButton
      diagnosisId={deletableId}
      onDeleted={() => {
        router.replace(MY_REPORT_PATHS.diagnoses);
        s.forgetDiagnoses([deletableId]);
      }}
    />
  );

  return (
    <PageShell back={{ fallbackHref: "/diagnose", label: "처음으로", action: deleteAction }}>
      {report && (
        <DiagnosisReportView
          // 제목은 진단 때 위치·업종이다. 지도에서 바꿨으면 지금 고른 값과 다시 진단하기를 안내한다 (SCRUM-242)
          neighborhood={s.reportPlace.neighborhood}
          category={s.reportPlace.category}
          changedSelection={
            s.reportPlace.changed
              ? { neighborhood: s.neighborhood, category: s.category, onRediagnose: () => go("diagnose") }
              : null
          }
          report={{ ...report, loss }}
          areaProvided={Number(s.formState.areaM2) > 0}
          formState={s.formState}
          onChangeForm={s.setFormState}
          sliderRentMan={s.sliderRentMan}
          initialRentMan={s.initialRentMan}
          onSliderRentChange={s.changeSliderRent}
          onSliderRentCommit={rentSimulation.commit}
          isSliderSyncing={rentSimulation.syncing}
          onViewInputs={() => setInputsOpen(true)}
          canViewInputs={s.diagnosedForm !== null}
          // 지금 위치·업종과 다른 진단은 넘기지 않고 연결 없이 계약 화면으로 간다.
          // 계약서 화면에서 이 진단의 연결을 끊었더라도 여기서 넘어가면 다시 잇는다
          onGoContract={() => {
            if (matchedDiagnosisId) allowDiagnosisLink(matchedDiagnosisId);
            navigate(contractHref(matchedDiagnosisId));
          }}
          // 진단한 업종을 넘긴다. 체크리스트 기록이 있으면 체크리스트 화면이 기록을 먼저 보여 준다 (SCRUM-166)
          onGoGuide={() => navigate(guideHref(isCategoryId(s.category.id) ? s.category.id : undefined))}
        />
      )}
      {s.diagnosedForm && (
        <DiagnosisInputsDialog
          open={inputsOpen}
          onOpenChange={setInputsOpen}
          description="진단한 뒤에는 바꿀 수 없어요. 다른 값으로 보려면 새로 진단해 주세요."
          address={s.neighborhood.pinAddress ?? s.neighborhood.addr}
          categoryName={s.category.label}
          form={s.diagnosedForm}
          onNewDiagnosis={() => {
            s.startNewDiagnosis();
            go("diagnose");
          }}
        />
      )}
    </PageShell>
  );
}

/**
 * 진단에 쓴 입력값을 읽기 전용으로 보여 주는 팝업. 결과 화면과 결과 미리보기가 함께 쓴다.
 * `onNewDiagnosis`가 있으면 새로 진단하기를 왼쪽, 닫기를 오른쪽에 둔다 (SCRUM-253)
 */
function DiagnosisInputsDialog({
  open,
  onOpenChange,
  description,
  address,
  categoryName,
  form,
  onNewDiagnosis,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  address: string;
  categoryName: string;
  form: FormState;
  onNewDiagnosis?: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogIcon>
            <ClipboardList />
          </AlertDialogIcon>
          <AlertDialogTitle>진단에 쓴 입력값</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <DiagnosisInputSummary
          className="min-h-0 overflow-y-auto"
          groups={diagnosisInputSummary({ address, categoryName, form })}
        />
        <AlertDialogFooter>
          {onNewDiagnosis && <AlertDialogAction onClick={onNewDiagnosis}>새로 진단하기</AlertDialogAction>}
          <AlertDialogCancel>닫기</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** 진단 입력의 결과 미리보기 주소 (SCRUM-253) */
const DIAGNOSIS_PREVIEW_PATH = "/diagnose/preview";

/**
 * 결과 미리보기. 진단하면 어떤 결과 화면을 받는지 예시 결과(lib/diagnosis-preview)로 보여 준다 (SCRUM-253).
 * 실제 진단 상태는 읽거나 바꾸지 않는다. 월세 슬라이더와 중도 종료 조건은 이 화면 안에서만 다시 계산한다.
 */
export function DiagnosisPreviewScreen() {
  const go = useGoScreen();
  const initial = useMemo(() => buildDiagnosisPreview(), []);
  const initialRentMan = Number(initial.form.rentMan);
  const [rentMan, setRentMan] = useState(initialRentMan);
  const [form, setForm] = useState(initial.form);
  const preview = useMemo(() => buildDiagnosisPreview(form, rentMan), [form, rentMan]);
  const [inputsOpen, setInputsOpen] = useState(false);
  // 로그인 없이 열리는 화면이다 (SCRUM-325). 진단 입력(S04)은 로그인해야 쓸 수 있어 버튼이 로그인 창을 띄운다
  const guest = useSessionStatus() !== "logged_in";
  return (
    <PageShell back={{ fallbackHref: "/diagnose", label: "처음으로" }}>
      <div className="mx-auto max-w-xl space-y-4">
        <div
          role="note"
          className="flex items-start gap-2 rounded-2xl border border-brand-200 bg-primary-soft px-4 py-3 text-sm text-foreground"
        >
          <Eye className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <span>
            <b>미리보기 · 예시 결과예요.</b> 진단하면 내가 고른 자리와 입력한 비용으로 이런 결과를 받아요.
            {guest && " 로그인하면 내 값으로 진단할 수 있어요."}
          </span>
        </div>
        <DiagnosisReportView
          preview
          neighborhood={preview.neighborhood}
          category={preview.category}
          report={preview.report}
          areaProvided
          formState={form}
          onChangeForm={setForm}
          sliderRentMan={rentMan}
          initialRentMan={initialRentMan}
          onSliderRentChange={setRentMan}
          isSliderSyncing={false}
          onViewInputs={() => setInputsOpen(true)}
          canViewInputs
          onGoContract={() => {}}
          onGoGuide={() => {}}
        />
        <button
          type="button"
          onClick={() => go("diagnose")}
          className="flex min-h-12 w-full items-center justify-center gap-1 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          {guest ? (
            "로그인하고 내 값으로 진단하기"
          ) : (
            <>
              <ChevronLeft className="size-5" aria-hidden="true" />
              진단 입력으로 돌아가기
            </>
          )}
        </button>
      </div>
      {/* 예시 결과에 쓴 값이다. 결과 화면에서 바꿔 본 중도 종료 조건이 아니라 처음 예시 값을 보여 준다.
          실제 진단 상태를 바꾸지 않도록 새로 진단하기는 두지 않는다 */}
      <DiagnosisInputsDialog
        open={inputsOpen}
        onOpenChange={setInputsOpen}
        description="미리보기 예시에 쓴 값이에요. 진단하면 직접 입력한 값으로 계산해요."
        address={initial.neighborhood.pinAddress ?? initial.neighborhood.addr}
        categoryName={initial.category.label}
        form={initial.form}
      />
    </PageShell>
  );
}

/** S06–S08 계약서 검토 */
export function ContractScreen() {
  const go = useGoScreen();
  const { navigate } = useRequireLogin();
  const s = useStartup();
  const sessionVersion = useSessionVersion();
  return (
    <PageShell>
      <CoachMarks page="contract" />
      <ContractView
        key={sessionVersion}
        contractStage={s.contractStage}
        setContractStage={s.setContractStage}
        contractFields={s.contractFields}
        setContractFields={s.setContractFields}
        contractDraft={s.contractDraft}
        setContractDraft={s.setContractDraft}
        appliedContract={s.appliedContract}
        setAppliedContract={s.setAppliedContract}
        // 결과 화면은 아직 계산한 결과가 없으면 스스로 계산하므로 go() 를 거치지 않는다
        onGoReport={(diagnosisId) => navigate(reportHref(diagnosisId))}
        onGoPolicy={() => go("policy")}
        onGoGuide={() => go("guide")}
      />
    </PageShell>
  );
}

/**
 * S12 체크리스트. /guide?category= (guideHref)로 오면 그 업종을 미리 고른다. 정적 HTML은 쿼리 없이 그린다.
 * 남은 기록(1업종)이 있으면 그 체크리스트부터 보여 준다 (SCRUM-166).
 * 로그인했으면 계정 기록을 불러온다(A35, SCRUM-277). 불러오는 동안과 실패했을 때는 이 브라우저 기록으로 보여 준다.
 */
export function GuideScreen() {
  const go = useGoScreen();
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => "",
  );
  // 정적 HTML 은 기록 없이 그리고, 브라우저에서 한 번 다시 그리며 저장된 기록을 읽는다
  const hydrated = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  const loggedIn = useSessionStatus() === "logged_in";
  const sessionVersion = useSessionVersion();
  // 계정 세대가 바뀌면 그때의 브라우저 기록을 다시 읽는다.
  const localSnapshot = useMemo(
    () => ({ sessionVersion, record: hydrated ? loadChecklistRecord() : null }),
    [hydrated, sessionVersion],
  );
  const localRecord = localSnapshot.record;
  // 계정에서 불러온 기록. 이 브라우저 기록과 같으면 두지 않는다(화면을 다시 그리지 않는다)
  const [account, setAccount] = useState<{ sessionVersion: number; record: ChecklistRecord | null } | null>(null);
  useEffect(() => {
    if (!hydrated || !loggedIn || !accountSyncEnabled()) return;
    const controller = new AbortController();
    const startRevision = checklistSync.revision();
    // 불러오는 동안 체크하면 예전 기록으로 이 브라우저 기록을 덮지 않는다 (SCRUM-287)
    const isStale = () => controller.signal.aborted || checklistSync.revision() !== startRevision;
    void loadAccountChecklistRecord({ local: localRecord, signal: controller.signal, isStale }).then((result) => {
      // 불러오는 동안 사용자가 체크했으면 지금 화면의 값이 더 새롭다
      if (isStale()) return;
      if (result.status === "stale") return;
      if (result.status === "failed") {
        // 로그인이 끝나 실패한 것이면(401) 로그인 전처럼 이 브라우저 기록만 쓰면 되므로 알리지 않는다
        if (accountSyncEnabled()) {
          notify.info("계정에 저장한 체크리스트를 불러오지 못했어요", {
            description: "이 기기에 남은 기록으로 보여 줘요.",
          });
        }
        return;
      }
      if (!sameChecklistRecord(result.record, localRecord)) setAccount({ sessionVersion, record: result.record });
    });
    return () => controller.abort();
  }, [hydrated, loggedIn, localRecord, sessionVersion]);
  const fromAccount = loggedIn && account?.sessionVersion === sessionVersion;
  const savedRecord = fromAccount ? account.record : localRecord;
  const { category } = parseGuideQuery(new URLSearchParams(search));
  return (
    <PageShell>
      <CoachMarks page="guide" />
      <GuideView
        key={`${search}|${hydrated}|${loggedIn}|${sessionVersion}|${fromAccount}`}
        initialCategory={category}
        savedRecord={savedRecord}
        onGoMap={() => go("map")}
        onGoContract={() => go("contract")}
        onGoPolicy={() => go("policy")}
      />
    </PageShell>
  );
}
