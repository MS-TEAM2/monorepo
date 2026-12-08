"use client";

import { ChevronRight, LogIn, LogOut, Trash2, UserX } from "lucide-react";
import { useEffect, useState } from "react";

import { notify } from "@/components/feedback/toast";
import { DeletionResult, DELETION_TARGETS } from "@/components/about-data/delete-my-data";
import { SignedInAs, UnlinkGuide, WithdrawResult } from "@/components/about-data/account-section";
import { useRequireLogin } from "@/components/auth/login-required";
import { ErrorNotice } from "@/components/feedback/error-notice";
import { Mascot } from "@/components/mascot";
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
import { Skeleton } from "@/components/ui/skeleton";
import { ERROR_COPY, toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import { deleteMyData, getMe, logout, peekMe, withdraw, type DeletionOutcome, type Me } from "@/lib/api/users";
import { getSessionToken, getSessionVersion } from "@/lib/session";
import { useSessionStatus, useSessionVersion } from "@/lib/use-session";

/**
 * 마이페이지 맨 위 프로필. 누가 로그인했는지와 기록 수를 한눈에 보여 준다.
 * 로그인 전에는 로그인 버튼을 둔다.
 */
/** 기록 수는 전체 개수 `3건` 꼴이다(lib/record-pages). 아직 받지 못했으면 null 이라 `…` 로 둔다 */
export function MyProfileCard({
  diagnosisCount,
  contractCount,
}: {
  diagnosisCount: string | null;
  contractCount: string | null;
}) {
  const session = useSessionStatus();
  const { openLogin } = useRequireLogin();
  const me = useMe(session === "logged_in");

  return (
    <section
      aria-labelledby="my-profile"
      className="flex items-center gap-4 rounded-3xl border border-border bg-card p-5 shadow-sm"
    >
      <Mascot mood="happy" className="size-16" />
      <div className="min-w-0 flex-1 space-y-1">
        <h2 id="my-profile" className="text-lg font-extrabold text-foreground">
          내 창업 준비
        </h2>
        {session !== "logged_in" ? (
          <button
            type="button"
            onClick={() => openLogin()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <LogIn className="size-4" aria-hidden="true" />
            로그인
          </button>
        ) : me.kind === "ok" ? (
          <SignedInAs me={me.me} />
        ) : me.kind === "error" ? (
          <p className="text-sm text-ink-500">계정 정보를 불러오지 못했어요.</p>
        ) : (
          <Skeleton className="h-4 w-40 rounded-md" />
        )}
        {/* 건수 스켈레톤(Skeleton 은 div)이 들어가므로 p 가 아니라 div 로 둔다. p 안의 div 는 HTML 오류다 */}
        <div className="flex gap-1.5 pt-1 text-xs">
          <a href="#my-diagnoses" className="rounded-full bg-secondary px-2.5 py-1 font-bold text-ink-600">
            진단{" "}
            <span className="text-primary tabular-nums">{diagnosisCount ?? <CountSkeleton label="진단 개수" />}</span>
          </a>
          <a href="#my-contracts" className="rounded-full bg-secondary px-2.5 py-1 font-bold text-ink-600">
            계약서{" "}
            <span className="text-primary tabular-nums">{contractCount ?? <CountSkeleton label="계약서 개수" />}</span>
          </a>
        </div>
      </div>
    </section>
  );
}

type MeState = { kind: "loading" } | { kind: "ok"; me: Me } | { kind: "error" };

function useMe(enabled: boolean): MeState {
  // 이미 받아 둔 내 정보가 있으면 스켈레톤 없이 바로 보여 주고, 오래됐으면 조용히 다시 받는다 (SCRUM-380)
  const [state, setState] = useState<MeState>(() => {
    const cached = peekMe();
    return cached ? { kind: "ok", me: cached } : { kind: "loading" };
  });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    getMe(controller.signal).then(
      (me) => setState({ kind: "ok", me }),
      () => {
        if (!controller.signal.aborted) setState({ kind: "error" });
      },
    );
    return () => controller.abort();
  }, [enabled]);
  return state;
}

type Confirm = "delete" | "withdraw" | null;
type Result =
  | { kind: "logged_out"; serverConfirmed: boolean }
  | { kind: "deleted"; outcome: DeletionOutcome }
  | { kind: "withdrawn"; outcome: DeletionOutcome };

/**
 * 마이페이지 맨 아래 계정 메뉴. 자주 쓰지 않고 되돌릴 수 없는 동작이라 작게 둔다.
 * 로그아웃은 한 줄 메뉴, 데이터 삭제·회원 탈퇴는 회색 글자 버튼이고, 누르면 확인 창을 띄운다.
 * 결과 문구는 about-data 의 DeletionResult·WithdrawResult 를 함께 쓴다 (A02·A29·A30).
 */
export function MyAccountMenu({
  onCleared,
}: {
  /** 로그아웃·삭제·탈퇴 뒤 이 브라우저의 화면 상태(진단 입력·계약서 단계)를 비운다 */
  onCleared: () => void;
}) {
  const session = useSessionStatus();
  const sessionVersion = useSessionVersion();
  const [busy, setBusy] = useState<"logout" | "delete" | "withdraw" | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [error, setError] = useState<{ action: "delete" | "withdraw"; kind: ApiErrorKind } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [stateSessionVersion, setStateSessionVersion] = useState(sessionVersion);
  if (stateSessionVersion !== sessionVersion && session === "logged_in") {
    setStateSessionVersion(sessionVersion);
    setBusy(null);
    setConfirm(null);
    setError(null);
    setResult(null);
  }

  async function onLogout() {
    setBusy("logout");
    const outcome = await logout();
    if (getSessionToken() !== null) {
      setBusy(null);
      return;
    }
    setResult({ kind: "logged_out", ...outcome });
    notify.success("로그아웃했어요");
    onCleared();
    setBusy(null);
  }

  async function run(action: "delete" | "withdraw") {
    const startedSession = getSessionVersion();
    setConfirm(null);
    setBusy(action);
    setError(null);
    try {
      if (action === "delete") {
        const outcome = await deleteMyData();
        if (startedSession !== getSessionVersion()) return;
        onCleared();
        setResult({ kind: "deleted", outcome });
        notify.success(outcome === "deleting" ? "데이터 삭제를 요청했어요" : "데이터를 삭제했어요");
      } else {
        const outcome = await withdraw();
        if (getSessionToken() !== null) return;
        onCleared();
        setResult({ kind: "withdrawn", outcome });
        notify.success("회원 탈퇴를 마쳤어요");
      }
    } catch (caught) {
      if (startedSession !== getSessionVersion()) return;
      const kind = toErrorKind(caught);
      setError({ action, kind });
      notify.error(action === "delete" ? "데이터를 삭제하지 못했어요" : "탈퇴하지 못했어요", {
        description: ERROR_COPY[kind].description,
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="account" className="space-y-3">
      <h2 id="account" className="text-base font-extrabold text-ink-600">
        계정
      </h2>

      {result?.kind === "withdrawn" && <WithdrawResult outcome={result.outcome} />}
      {result?.kind === "deleted" && <DeletionResult outcome={result.outcome} />}
      {result?.kind === "logged_out" && (
        <p role="status" className="text-sm font-bold text-success-500">
          로그아웃했어요.
          {!result.serverConfirmed && " 서버 확인은 못 했지만 이 기기에서는 로그아웃됐어요."}
        </p>
      )}
      {error && (
        <ErrorNotice
          kind={error.kind}
          context={
            error.action === "delete"
              ? "삭제하지 못했어요. 자료는 그대로예요."
              : "탈퇴하지 못했어요. 계정은 그대로예요."
          }
          onRetry={() => void run(error.action)}
        />
      )}

      {session === "logged_in" && (
        <>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void onLogout()}
            className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 text-[15px] font-bold text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
          >
            <LogOut className="size-5 text-ink-400" aria-hidden="true" />
            <span className="flex-1 text-left">{busy === "logout" ? "로그아웃하는 중…" : "로그아웃"}</span>
            <ChevronRight className="size-4 text-ink-300" aria-hidden="true" />
          </button>

          {/* 되돌릴 수 없는 동작은 눈에 띄지 않게 작은 회색 글자로 둔다. 누르는 영역은 44px 을 지킨다 */}
          <div className="flex items-center justify-center gap-1 text-xs text-ink-400">
            <button
              id="delete-my-data"
              type="button"
              disabled={busy !== null}
              onClick={() => setConfirm("delete")}
              className="min-h-11 px-2 underline-offset-2 hover:underline disabled:opacity-50"
            >
              {busy === "delete" ? "삭제하는 중…" : "내 데이터 모두 삭제"}
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setConfirm("withdraw")}
              className="min-h-11 px-2 underline-offset-2 hover:underline disabled:opacity-50"
            >
              {busy === "withdraw" ? "탈퇴하는 중…" : "회원 탈퇴"}
            </button>
          </div>
        </>
      )}

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogIcon tone="destructive">{confirm === "withdraw" ? <UserX /> : <Trash2 />}</AlertDialogIcon>
            <AlertDialogTitle>
              {confirm === "withdraw" ? "회원 탈퇴할까요?" : "내 데이터를 모두 삭제할까요?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "withdraw"
                ? "모든 기기의 로그인이 바로 끝나고, 계정과 진단·계약·저장한 자리 자료를 모두 삭제해요. 되돌릴 수 없어요."
                : "계정과 로그인은 그대로 두고 아래 자료를 지워요. 되돌릴 수 없어요."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="min-h-0 overflow-y-auto">
            {confirm === "withdraw" ? (
              <UnlinkGuide />
            ) : (
              <ul className="list-disc space-y-0.5 rounded-2xl bg-secondary py-3 pr-3 pl-7 text-sm text-ink-700">
                {DELETION_TARGETS.map((target) => (
                  <li key={target}>{target}</li>
                ))}
              </ul>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => confirm && void run(confirm)}>
              {confirm === "withdraw" ? "탈퇴" : "모두 삭제"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** 개수를 불러오는 중. 글자 대신 움직이는 자리로 보여 준다 */
function CountSkeleton({ label }: { label: string }) {
  return (
    <>
      <Skeleton className="ml-0.5 inline-block h-3 w-5 rounded-sm align-middle" aria-hidden="true" />
      <span className="sr-only">{label}를 불러오는 중이에요</span>
    </>
  );
}
