"use client";

import { Camera, FileText, ScanLine, Unlink, Upload, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";

import { GuestPreviewNote } from "@/components/auth/guest-preview-note";
import { useRequireLogin } from "@/components/auth/login-required";
import { SampleDataNotice } from "@/components/feedback/sample-data";
import { alertAt, notify } from "@/components/feedback/toast";
import { ContractScan } from "@/components/illustrations";
import { CheckCircle } from "@/components/screens/check-circle";
import { useAppInfo } from "@/hooks/use-app-info";
import { AnalysisFailure, AnalysisProgress } from "@/components/screens/contract-progress";
import { ProcessingContractNotice } from "@/components/screens/contract-record-list";
import { StickyActions } from "@/components/screens/sticky-actions";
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
import { useContractDetail } from "@/components/screens/use-contract-detail";
import { MascotSpinner } from "@/components/mascot";
import { createContract } from "@/lib/api/contracts";
import { getDiagnosis, type DiagnosisDetail } from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";
import { categoryLabel } from "@/lib/categories";
import {
  CONTRACT_CONSENT_REFUSAL,
  CONTRACT_CONSENT_VERSION,
  CONTRACT_CONSENTS,
  type ContractConsent,
} from "@/lib/contract-consent";
import { prepareContractPhotos } from "@/lib/contract-image";
import {
  ACCEPTED_TYPES,
  addContractFiles,
  buildContractForm,
  CAMERA_TYPES,
  canSubmitContract,
  forgetDiagnosisLink,
  formatFileSize,
  isDiagnosisLinkForgotten,
  linkableDiagnosisId,
  uploadFailure,
  type ContractDraft,
  type DiagnosisLinkStatus,
  type UploadFailure,
} from "@/lib/contract-upload";
import { formatMan } from "@/lib/mock/startup/calc";
import { haptic, scanContractPages, supportsNativeScan } from "@/lib/native";
import { useTabState } from "@/lib/tab-state";
import { contractReviewHref } from "@/lib/routes";
import { getSessionStatus, getSessionVersion } from "@/lib/session";
import { useSessionStatus, useSessionVersion } from "@/lib/use-session";
import { cn } from "@/lib/utils";

/** 로그아웃 상태로 실제 올리기를 누르면 띄우는 로그인 창 제목 */
const UPLOAD_FEATURE = "계약서 올리기";

type LoadedDiagnosis = {
  id: string;
  status: "ready" | "not_found" | "error";
  detail: DiagnosisDetail | null;
};

/** S06 계약서 올리기: 개인정보 처리 동의 → 파일 선택·촬영 → A15 */
export function ContractUpload({
  diagnosisId,
  onShowExample,
  onAccepted,
  onLinkChange,
}: {
  /** 진단 결과에서 왔으면 `?diagnosis=` 값. 없으면 연결 없이 올린다 */
  diagnosisId: string | null;
  /** 미리 만들어 둔 예시 계약서의 조건 확인 단계로 간다 */
  onShowExample: (draft: ContractDraft) => void;
  /** A15 가 접수했을 때 */
  onAccepted?: (draft: ContractDraft) => void;
  /** 연결하려는 진단이 바뀔 때. 진단을 찾을 수 없거나 연결을 해제하면 null */
  onLinkChange?: (diagnosisId: string | null) => void;
}) {
  const [consents, setConsents] = useTabState<boolean[]>("contract.consents", () => CONTRACT_CONSENTS.map(() => false));
  const [files, setFiles] = useTabState<File[]>("contract.files", []);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  // 접수한 계약. 있으면 같은 화면에서 분석 단계를 보여 준다. 탭을 옮겼다 와도 이어서 본다 (SCRUM-380)
  const [acceptedId, setAcceptedId] = useTabState<string | null>("contract.acceptedId", null);
  const [loaded, setLoaded] = useState<LoadedDiagnosis | null>(null);
  const [unlinkedId, setUnlinkedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const sessionVersion = useSessionVersion();
  const isCurrentSession = () => sessionVersion === getSessionVersion();
  // 로그아웃 상태에서는 예시 계약서만 쓴다. 진단 조회(A11)·접수(A15)를 부르지 않는다 (SCRUM-325)
  const guest = useSessionStatus() !== "logged_in";
  const { openLogin } = useRequireLogin();

  // X 로 끊은 진단은 탭을 옮겼다 와도 다시 잇지 않는다
  const linkId =
    diagnosisId && diagnosisId !== unlinkedId && !isDiagnosisLinkForgotten(diagnosisId) && !guest ? diagnosisId : null;
  const current = linkId && loaded?.id === linkId ? loaded : null;
  const link: DiagnosisLinkStatus = linkId ? (current?.status ?? "loading") : "none";
  const linkableId = linkableDiagnosisId(linkId, link);

  useEffect(() => {
    onLinkChange?.(linkableId);
  }, [linkableId, onLinkChange]);

  useEffect(() => {
    if (!linkId) return;
    let ignore = false;
    getDiagnosis(linkId).then(
      (detail) => {
        if (!ignore) setLoaded({ id: linkId, status: "ready", detail });
      },
      (error: unknown) => {
        if (ignore) return;
        const missing = error instanceof ApiError && (error.status === 404 || error.status === 422);
        setLoaded({ id: linkId, status: missing ? "not_found" : "error", detail: null });
      },
    );
    return () => {
      ignore = true;
    };
  }, [linkId, attempt]);

  const analyzing = acceptedId !== null;
  const analysis = useContractDetail(acceptedId);
  const analyzed = analysis.current?.detail ?? null;
  const analysisLost = acceptedId !== null && analysis.current?.failure != null;
  const analysisReady = analyzed !== null && analyzed.status !== "processing" && analyzed.status !== "failed";

  const allConsented = consents.every(Boolean);
  const stickyPickRef = useRef<HTMLInputElement>(null);
  const consentRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const analysisRef = useRef<HTMLDivElement>(null);
  /** 방금 올려서 분석이 시작됐다. 저장해 둔 화면을 다시 열 때는 스크롤하지 않는다 */
  const justAccepted = useRef(false);
  const appInfo = useAppInfo();
  const canScan = supportsNativeScan(appInfo);
  // 브라우저(웹)에서는 카메라 찍기 버튼을 두지 않는다. 앱에서만 스캐너(구버전 앱은 카메라)를 연다
  const showCamera = appInfo !== null;
  const [scanning, setScanning] = useState(false);
  /** 고른 사진을 줄여 다시 그리는 중. 이 동안 파일 목록이 바뀌지 않게 고르기·빼기·올리기를 막는다 */
  const [preparing, setPreparing] = useState(false);
  const busy = submitting || preparing;
  const canSubmit = canSubmitContract({ consents, fileCount: files.length, link, submitting });

  // 올리면 파일 목록·동의 칸이 사라지고 분석 단계가 그 자리에 나타난다. 아래로 내려가 있던 화면이 빈 곳에 남지 않게 분석 단계 맨 위로 데려간다
  useEffect(() => {
    if (!acceptedId || !justAccepted.current) return;
    justAccepted.current = false;
    const frame = requestAnimationFrame(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      analysisRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [acceptedId]);

  const changeConsents = (next: boolean[]) => {
    setConsents(next);
    if (next.every(Boolean) && !allConsented) haptic("light");
    setFailure(null);
  };

  const changeFiles = (next: File[]) => {
    setFiles(next);
    setFailure(null);
  };

  /** 다시 분석하기. 올려 둔 계약은 그대로 두고 화면만 처음(동의·스캔·파일 고르기)으로 돌린다 */
  const restart = () => {
    setAcceptedId(null);
    setFiles([]);
    setFailure(null);
  };

  /** 동의 전에 찍기·고르기·올리기를 누르면 토스트로 알리고 동의 칸으로 데려간다 */
  const askConsent = () =>
    alertAt(consentRef.current, "필수 항목에 동의해 주세요", { description: "동의하면 바로 찍거나 고를 수 있어요." });

  /** 로그아웃 상태면 로그인 창을 띄우고 true. 정적 HTML 은 로그아웃 상태로 그려지므로 누른 순간의 저장소를 읽는다 */
  const promptLogin = () => {
    if (!isCurrentSession()) return true;
    if (getSessionStatus() === "logged_in") return false;
    openLogin(undefined, UPLOAD_FEATURE);
    return true;
  };
  const lockedPick = () => {
    if (!promptLogin()) askConsent();
  };

  /** 파일이 없을 때 하단 버튼. 앱은 스캐너를, 그 밖에는 파일 창을 연다 */
  const startPick = () => {
    if (promptLogin()) return;
    if (!allConsented) return askConsent();
    if (canScan) return void scan();
    stickyPickRef.current?.click();
  };

  const showExample = () => {
    if (isCurrentSession()) onShowExample({ files, diagnosisId: linkableId, contractId: null });
  };

  const pickFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    // 같은 파일을 지웠다가 다시 고를 수 있게 비운다
    event.target.value = "";
    // 동의 전에는 파일 창을 열지 않지만, 키보드 등으로 열렸어도 받지 않는다 (R6)
    if (picked.length === 0 || !allConsented || guest || busy || !isCurrentSession()) return;
    // 큰 사진(iPhone 사진 보관함의 HEIC 등)은 글자 인식에 맞게 줄여 JPEG 로 다시 그린다 (SCRUM-306)
    setPreparing(true);
    try {
      const prepared = await prepareContractPhotos(picked);
      if (isCurrentSession()) addPicked(prepared);
    } finally {
      setPreparing(false);
    }
  };

  const addPicked = (picked: File[]) => {
    const result = addContractFiles(files, picked);
    changeFiles(result.files);
    if (result.error) {
      notify.error(result.error);
      haptic("error");
    } else {
      haptic("light");
    }
  };

  /** 앱 계약서 스캐너. 안내 테두리 안만 잘라 올리므로 글자 인식이 더 잘 된다 */
  const scan = async () => {
    if (promptLogin()) return;
    if (!allConsented) return askConsent();
    setScanning(true);
    try {
      const scanned = await scanContractPages(10 - files.length);
      if (scanned.length > 0 && isCurrentSession()) addPicked(scanned);
    } catch {
      if (isCurrentSession())
        notify.error("스캐너를 열지 못했어요", { description: "`파일 고르기`로 사진을 골라 주세요." });
    } finally {
      setScanning(false);
    }
  };

  const submit = async () => {
    if (submitting || !isCurrentSession()) return;
    if (promptLogin()) return;
    if (!allConsented) return askConsent();
    if (files.length === 0) {
      return alertAt(pickerRef.current, "올릴 계약서를 찍거나 골라 주세요");
    }
    if (link === "loading")
      return notify.info("연결할 진단을 불러오는 중이에요", { description: "잠시 후 다시 눌러 주세요." });
    if (!canSubmit)
      return notify.error("연결할 진단을 확인해 주세요", {
        description: "위에서 다시 불러오거나 연결 없이 올려 주세요.",
      });
    setSubmitting(true);
    setFailure(null);
    try {
      const { id } = await createContract(
        buildContractForm(files, { consentVersion: CONTRACT_CONSENT_VERSION, diagnosisId: linkId }),
      );
      if (!isCurrentSession()) return;
      onAccepted?.({ files, diagnosisId: linkId, contractId: id });
      haptic("success");
      notify.info("계약서를 분석 중이에요", { description: "분석이 완료되면 푸시/알림으로 알려드려요." });
      setFiles([]);
      justAccepted.current = true;
      setAcceptedId(id);
    } catch (error) {
      if (!isCurrentSession()) return;
      const next = uploadFailure(error, { linked: linkId !== null });
      if (next.kind === "diagnosis_not_found" && linkId) {
        setLoaded({ id: linkId, status: "not_found", detail: null });
      } else {
        setFailure(next);
        if (next.kind === "message") notify.error(next.title, { description: next.description });
      }
    } finally {
      if (isCurrentSession()) setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {guest && (
        <GuestPreviewNote title="로그인하면 내 계약서를 올려 검토할 수 있어요" feature={UPLOAD_FEATURE}>
          지금은 위의 ‘결과 미리보기’로 계약서 반영 결과를 미리 볼 수 있어요.
        </GuestPreviewNote>
      )}

      <DiagnosisTarget
        status={link}
        diagnosis={current?.detail ?? null}
        onRetry={() => {
          setLoaded(null);
          setAttempt((count) => count + 1);
        }}
        onUnlink={() => {
          if (linkId) forgetDiagnosisLink(linkId);
          setUnlinkedId(linkId);
        }}
      />

      {/* 접수하면 같은 화면에서 동의·찍기·고르기 대신 분석 단계를 보여 준다 (SCRUM-380) */}
      {!analyzing && (
        <>
          {/* 올리면 무엇이 되는지 먼저 보여 준다. 실제 순서라 번호를 붙인다 */}
          <div className="flex items-center gap-4 rounded-2xl bg-brand-50 p-4">
            <ContractScan className="w-24 shrink-0" />
            <ol className="space-y-1.5 text-sm text-ink-700">
              {["계약서를 찍거나 골라요", "보증금·월세·조항을 정리해요", "내 진단 손익에 반영해요"].map((text, i) => (
                <li key={text} className="flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-extrabold text-primary-foreground">
                    {i + 1}
                  </span>
                  {text}
                </li>
              ))}
            </ol>
          </div>

          {/* 동의 → 촬영·선택 순서는 스펙(contract-privacy-consent R6)대로 둔다. 동의 전에 누르면 동의 칸으로 안내한다 */}
          <div ref={consentRef} tabIndex={-1} className="scroll-mt-24 outline-none">
            <ContractConsentList checked={consents} disabled={submitting} onChange={changeConsents} />
          </div>

          <div ref={pickerRef} className="space-y-2 rounded-2xl">
            <div className={cn("grid gap-2", showCamera && "grid-cols-[1.4fr_1fr]")}>
              {canScan ? (
                <button
                  type="button"
                  onClick={scan}
                  disabled={busy || scanning}
                  aria-disabled={!allConsented || guest || undefined}
                  className={cn(
                    "flex min-h-24 flex-col justify-between gap-3 rounded-2xl p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                    allConsented && !guest
                      ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                      : "bg-primary/55 text-primary-foreground",
                  )}
                >
                  {scanning ? <MascotSpinner className="size-6" /> : <ScanLine className="size-6" aria-hidden="true" />}
                  <span>
                    <span className="block text-[15px] leading-tight font-extrabold">
                      {scanning ? "스캐너 여는 중…" : "계약서 스캔하기"}
                    </span>
                    <span className="block text-xs opacity-80">안내선에 맞춰 한 장씩</span>
                  </span>
                </button>
              ) : showCamera ? (
                <FilePicker
                  primary
                  icon={<Camera className="size-6" aria-hidden="true" />}
                  label="카메라로 찍기"
                  hint="종이 계약서"
                  accept={CAMERA_TYPES}
                  capture
                  locked={!allConsented || guest}
                  disabled={busy}
                  onLocked={lockedPick}
                  onChange={pickFiles}
                />
              ) : null}
              {/* 웹은 아래 고정 버튼이 `계약서 고르기`라서 파일을 올린 뒤에만 `계약서 추가하기`를 보여 준다.
                  앱은 스캔 옆 버튼이 그 자리라서 처음부터 `계약서 고르기`로 둔다 */}
              {(showCamera || files.length > 0) && (
                <FilePicker
                  compact={!showCamera}
                  icon={<Upload className={showCamera ? "size-6" : "size-5"} aria-hidden="true" />}
                  label={files.length > 0 ? "계약서 추가하기" : "계약서 고르기"}
                  hint="사진·PDF"
                  accept={ACCEPTED_TYPES}
                  multiple
                  locked={!allConsented || guest}
                  disabled={busy}
                  onLocked={lockedPick}
                  onChange={pickFiles}
                />
              )}
            </div>
            <p className="text-xs text-ink-500">
              여러 장이면 찍은 순서가 쪽 순서예요. JPG·PNG·PDF · 파일당 10MB · 합계 20MB · 최대 10쪽
            </p>
          </div>

          {files.length > 0 && (
            <ol aria-label="올릴 파일" className="space-y-2">
              <AnimatePresence initial={false}>
                {files.map((file, index) => (
                  <motion.li
                    key={`${file.name}-${file.size}-${file.lastModified}`}
                    layout
                    initial={{ opacity: 0, y: 8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, x: -24, transition: { duration: 0.15 } }}
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className="flex items-center gap-3 rounded-2xl border border-border bg-card py-1.5 pr-1.5 pl-1.5"
                  >
                    <FileThumb file={file} page={index + 1} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-foreground">{file.name}</span>
                      <span className="block text-xs text-ink-500">
                        {index + 1}쪽 · {formatFileSize(file.size)}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`${file.name} 빼기`}
                      onClick={() => changeFiles(files.filter((_, i) => i !== index))}
                      className="flex size-11 shrink-0 items-center justify-center rounded-xl text-ink-500 hover:bg-muted"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ol>
          )}
        </>
      )}

      {failure?.kind === "message" && (
        <ErrorMessage>
          <strong className="block">{failure.title}</strong>
          {failure.description}
        </ErrorMessage>
      )}
      {failure?.kind === "processing" && <ProcessingContractNotice />}
      {failure?.kind === "example" && <ExampleOffer onShowExample={showExample} />}
      {analyzing && (
        <div ref={analysisRef} className="scroll-mt-32 space-y-4">
          {analysisLost ? (
            <ErrorMessage>
              <strong className="block">계약서를 불러오지 못했어요</strong>
              분석을 이어서 볼 수 없어요. 다시 분석하기로 처음부터 올려 주세요.
            </ErrorMessage>
          ) : analyzed?.status === "failed" ? (
            <AnalysisFailure detail={analyzed} onReupload={restart} />
          ) : analysisReady ? (
            <div
              role="status"
              className="rounded-2xl border border-success-line bg-success-soft p-4 text-sm font-semibold text-success-700"
            >
              분석이 끝났어요. 아래 버튼으로 결과를 확인하고 조건을 고쳐 주세요.
            </div>
          ) : (
            <AnalysisProgress step={analyzed?.step ?? null} poll={analysis.poll} onCheck={analysis.checkNow} />
          )}
        </div>
      )}

      {/*
        화면 묶음 간격(space-y-5, 20px)에 버튼 줄의 흐림 여백(pt-5, 20px)이 더해져 위 내용과 40px 나 떨어져 보였다.
        위 간격만큼 끌어올려 보이는 간격을 흐림 여백 20px 로 맞춘다. 화면 아래에 붙어 있을 때는 차이가 없다
      */}
      <StickyActions surface="page" className="-mt-5">
        {analyzing ? (
          <div className="space-y-2">
            {/* 분석이 끝나기 전에는 누를 수 없다. 끝나면 조건 확인(스텝2)으로 간다 */}
            {analysisReady ? (
              <Link
                href={contractReviewHref(acceptedId)}
                data-coach="contract-submit"
                className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-primary font-extrabold text-primary-foreground shadow-float transition-colors hover:bg-primary-hover"
              >
                분석 결과 확인하기
              </Link>
            ) : (
              <button
                type="button"
                disabled
                data-coach="contract-submit"
                className="min-h-12 w-full rounded-2xl bg-muted font-extrabold text-ink-400 disabled:cursor-not-allowed"
              >
                분석 결과 확인하기
              </button>
            )}
            <button
              type="button"
              onClick={restart}
              className="flex min-h-11 w-full items-center justify-center rounded-2xl text-sm font-bold text-ink-600 underline underline-offset-2"
            >
              다시 분석하기
            </button>
          </div>
        ) : (
          <>
            {/* 파일이 없으면 스캔(앱)·고르기, 있으면 올리기. 준비가 덜 됐어도 누를 수 있게 둔다.
                누르면 무엇이 빠졌는지 토스트로 알리고 그 칸으로 데려간다 */}
            <button
              type="button"
              disabled={busy || scanning}
              aria-disabled={(files.length > 0 && !canSubmit) || undefined}
              onClick={files.length > 0 ? submit : startPick}
              data-coach="contract-submit"
              className={cn(
                "min-h-12 w-full rounded-2xl font-extrabold shadow-float transition-colors disabled:cursor-not-allowed",
                files.length === 0 || canSubmit || submitting
                  ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                  : "bg-muted text-ink-400 shadow-none",
              )}
            >
              {submitting ? (
                <span className="inline-flex items-center gap-1.5">
                  <MascotSpinner className="size-5" />
                  올리는 중이에요…
                </span>
              ) : preparing ? (
                "사진을 준비하고 있어요…"
              ) : files.length === 0 ? (
                canScan ? (
                  "계약서 스캔하기"
                ) : (
                  <span className="inline-flex items-center justify-center gap-1.5">
                    <Upload className="size-4" aria-hidden="true" />
                    계약서 고르기
                    <span className="text-xs font-semibold opacity-80">(사진, PDF)</span>
                  </span>
                )
              ) : guest ? (
                "로그인하고 계약서 올리기"
              ) : (
                "계약서 올리기"
              )}
            </button>
            <input
              ref={stickyPickRef}
              type="file"
              accept={ACCEPTED_TYPES.join(",")}
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={pickFiles}
              className="sr-only"
            />
          </>
        )}
      </StickyActions>
    </div>
  );
}

/** 계약서 개인정보 처리 동의 항목. 자세한 내용은 펼쳐 본다 */
export function ContractConsentList({
  checked,
  disabled = false,
  onChange,
}: {
  checked: readonly boolean[];
  disabled?: boolean;
  onChange: (next: boolean[]) => void;
}) {
  const all = checked.every(Boolean);
  return (
    <div className="space-y-2">
      <h2 className="text-base font-extrabold text-foreground">계약서 개인정보 처리 동의</h2>
      <p className="text-sm text-ink-500">
        원본·글자 인식 보관분과 검토 결과는 보관 기간이 달라요. 아래 내용에 동의해야 올릴 수 있어요.
      </p>
      <button
        type="button"
        role="checkbox"
        aria-checked={all}
        disabled={disabled}
        data-coach="contract-consent"
        onClick={() => onChange(CONTRACT_CONSENTS.map(() => !all))}
        className={cn(
          "flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 px-4 text-left text-[15px] font-extrabold transition-colors",
          all
            ? "border-primary bg-primary-soft text-primary"
            : "border-input bg-card text-foreground hover:border-brand-light",
        )}
      >
        <CheckCircle checked={all} />
        필수 항목 모두 동의하기
      </button>
      <div className="divide-y divide-line px-1">
        {CONTRACT_CONSENTS.map((consent, index) => (
          <ConsentRow
            key={consent.id}
            consent={consent}
            checked={checked[index] ?? false}
            disabled={disabled}
            onChange={(value) =>
              onChange(CONTRACT_CONSENTS.map((_, i) => (i === index ? value : (checked[i] ?? false))))
            }
          />
        ))}
      </div>
      <p className="text-[13px] leading-relaxed text-ink-500">{CONTRACT_CONSENT_REFUSAL}</p>
      <p className="text-xs text-ink-400">
        로그인 때 받은 이용약관 동의와는 따로 받아요. 초안 · 법률 검토 전 · 버전 {CONTRACT_CONSENT_VERSION}
      </p>
    </div>
  );
}

function ConsentRow({
  consent,
  checked,
  disabled,
  onChange,
}: {
  consent: ContractConsent;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl px-1 pt-3 select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="sr-only"
        />
        <CheckCircle checked={checked} />
        <span className="min-w-0">
          <span className="block text-sm font-bold text-foreground">
            <span className="text-primary">필수</span> {consent.title}
          </span>
          <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-500">{consent.summary}</span>
        </span>
      </label>
      <details className="pb-1 pl-10">
        <summary className="flex min-h-10 cursor-pointer items-center text-[13px] font-bold text-ink-500 underline underline-offset-2">
          자세히 보기
        </summary>
        <dl className="space-y-2 pb-3 text-sm">
          {consent.details.map((detail) => (
            <div key={detail.label}>
              <dt className="text-xs font-bold text-ink-500">{detail.label}</dt>
              <dd className="leading-relaxed text-foreground">{detail.text}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

/** 진단 결과에서 왔을 때 연결할 진단 (주소·업종·입력 월세) */
export function DiagnosisTarget({
  status,
  diagnosis,
  onRetry,
  onUnlink,
}: {
  status: DiagnosisLinkStatus;
  diagnosis: DiagnosisDetail | null;
  onRetry: () => void;
  onUnlink: () => void;
}) {
  const [confirmingUnlink, setConfirmingUnlink] = useState(false);
  if (status === "none") return null;
  if (status === "loading") {
    return (
      <p role="status" className="flex items-center gap-1.5 rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-500">
        <MascotSpinner motion="lights" />
        연결할 진단을 불러오는 중이에요…
      </p>
    );
  }
  if (status === "ready" && diagnosis) {
    return (
      // 업종을 바꿔 다시 진단하는 등 이 진단과 상관없는 계약서면 오른쪽 위 X 로 연결을 끊고 연결 없이 올린다
      <section
        aria-label="연결할 진단"
        className="relative space-y-1 rounded-2xl border border-brand-200 bg-primary-soft py-4 pr-12 pl-4"
      >
        <h2 className="text-xs font-bold text-primary">이 진단에 연결해요</h2>
        <p className="font-extrabold text-foreground">{diagnosis.address}</p>
        <p className="text-sm text-ink-600">
          {categoryLabel(diagnosis.category_id)} · 입력 월세 {formatMan(diagnosis.costs.monthly_rent)} (부가세{" "}
          {diagnosis.costs.rent_vat_included ? "포함" : "별도"})
        </p>
        <button
          type="button"
          onClick={() => setConfirmingUnlink(true)}
          aria-label="진단 연결 끊기"
          className="absolute top-1 right-1 flex size-11 items-center justify-center rounded-xl text-ink-500 transition-colors hover:bg-brand-100 hover:text-foreground"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
        <AlertDialog open={confirmingUnlink} onOpenChange={setConfirmingUnlink}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogIcon>
                <Unlink />
              </AlertDialogIcon>
              <AlertDialogTitle>진단 연결을 끊을까요?</AlertDialogTitle>
              <AlertDialogDescription>
                이 계약서는 진단과 연결하지 않고 올려요. 진단 결과에서 계약서 검토로 다시 넘어오면 다시 연결돼요.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>닫기</AlertDialogCancel>
              <AlertDialogAction onClick={onUnlink}>연결 끊기</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
    );
  }
  return (
    <div role="alert" className="space-y-2 rounded-2xl border border-warning-line bg-warning-soft p-4">
      <p className="text-sm font-bold text-warning-700">
        {status === "not_found"
          ? "연결할 진단을 찾을 수 없어요. 삭제됐거나 보관 기간이 지났을 수 있어요."
          : "연결할 진단을 불러오지 못했어요."}
      </p>
      <div className="flex flex-wrap gap-2">
        {status === "error" && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-11 rounded-xl border border-input bg-card px-4 text-sm font-bold text-ink-700"
          >
            다시 불러오기
          </button>
        )}
        <button
          type="button"
          onClick={onUnlink}
          className="min-h-11 rounded-xl border border-input bg-card px-4 text-sm font-bold text-ink-700"
        >
          연결 없이 올리기
        </button>
      </div>
    </div>
  );
}

/** 분석을 쓸 수 없을 때. 자동으로 넘어가지 않고 사용자가 눌러야 예시 결과를 본다 */
export function ExampleOffer({ onShowExample }: { onShowExample: () => void }) {
  return (
    <div role="alert" className="space-y-2">
      <SampleDataNotice>
        올린 파일은 분석되지 않았어요. 지금은 계약서 분석을 쓸 수 없어요. 아래 버튼을 누르면 미리 만들어 둔 예시 결과를
        보여 드려요.
      </SampleDataNotice>
      <button
        type="button"
        onClick={onShowExample}
        className="min-h-12 w-full rounded-2xl border border-brand-light bg-primary-soft font-extrabold text-primary"
      >
        예시 결과 보기
      </button>
    </div>
  );
}

function FilePicker({
  icon,
  label,
  hint,
  accept,
  multiple = false,
  capture = false,
  primary = false,
  compact = false,
  locked,
  disabled,
  onLocked,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  accept: readonly string[];
  multiple?: boolean;
  capture?: boolean;
  /** 강조 버튼(카메라). 종이 계약서를 찍는 경우가 가장 많다 */
  primary?: boolean;
  /** 한 줄짜리 얇은 버튼. 버튼이 하나뿐인 웹에서 쓴다 */
  compact?: boolean;
  /** 동의 전이거나 로그아웃 상태. 눌러도 파일 창을 열지 않고 onLocked 로 동의 칸이나 로그인 창을 안내한다 */
  locked: boolean;
  disabled: boolean;
  onLocked: () => void;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <label
      onClick={(event) => {
        if (!locked || disabled) return;
        event.preventDefault();
        onLocked();
      }}
      className={cn(
        "flex rounded-2xl text-left transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
        compact
          ? "min-h-14 items-center justify-center gap-2.5 px-4 py-3"
          : "min-h-24 flex-col justify-between gap-3 p-4",
        disabled && "cursor-not-allowed opacity-60",
        primary
          ? locked
            ? "bg-primary/55 text-primary-foreground"
            : "bg-primary text-primary-foreground hover:bg-primary-hover"
          : "border border-input bg-card text-foreground hover:border-brand-light",
        !disabled && "cursor-pointer",
      )}
    >
      {icon}
      <span className={cn(compact && "flex min-w-0 items-baseline gap-2")}>
        <span className={cn("block text-[15px] leading-tight font-extrabold", compact && "shrink-0")}>{label}</span>
        <span className={cn("block text-xs", primary ? "opacity-80" : "text-ink-500", compact && "truncate")}>
          {hint}
        </span>
      </span>
      <input
        type="file"
        accept={accept.join(",")}
        multiple={multiple}
        capture={capture ? "environment" : undefined}
        // 동의 전에는 입력을 막는다(R6). 라벨을 누르면 onLocked 가 동의 칸으로 안내한다
        disabled={disabled || locked}
        onChange={onChange}
        className="sr-only"
      />
    </label>
  );
}

/** 올릴 파일 미리보기. 이미지는 작은 썸네일, PDF 는 문서 아이콘. 주소는 화면을 떠나면 해제한다 */
function FileThumb({ file, page }: { file: File; page: number }) {
  const url = useMemo(
    () =>
      file.type.startsWith("image/") && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null,
    [file],
  );
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  return (
    <span className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-field">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- 로컬 파일 미리보기(blob:)라 next/image 를 쓸 수 없다
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <FileText className="size-5 text-brand" aria-hidden="true" />
      )}
      <span className="absolute right-0.5 bottom-0.5 rounded-md bg-foreground/80 px-1 text-[10px] font-bold text-card tabular-nums">
        {page}
      </span>
    </span>
  );
}

function ErrorMessage({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-2xl border border-destructive-line bg-destructive-soft px-4 py-3 text-sm font-semibold text-destructive-700"
    >
      {children}
    </p>
  );
}
