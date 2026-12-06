"use client";

import { ChevronLeft, ClipboardCheck, TriangleAlert } from "lucide-react";
import { createContext, Fragment, useContext, useId, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { alertAt } from "@/components/feedback/toast";
import { MascotLoader, MascotTip } from "@/components/mascot";
import { Reveal } from "@/components/motion";
import { DiagnosisInputSummary } from "@/components/screens/diagnosis-input-summary";
import { INC, NumberField, SMALL_TAP, type Increment } from "@/components/screens/number-field";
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
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { termsConfirmSummary, UNKNOWN_LABEL } from "@/lib/contract-apply";
import {
  buildTermsRequest,
  contractPeriod,
  dateFromInput,
  detailSummary,
  endDateAfter,
  formatDateInput,
  formatPeriod,
  inputFromDate,
  LOW_CONFIDENCE,
  MAX_SCOPE_LENGTH,
  periodProblem,
  REQUIRED_FIELD_KEYS,
  termCards,
  termsToSave,
} from "@/lib/contract-terms";
import { NOT_ENTERED } from "@/lib/diagnosis-summary";
import type { ContractField, ContractFieldDetail, YesNo } from "@/lib/mock/startup/types";
import { sanitizeNumber } from "@/lib/number-input";
import { cn } from "@/lib/utils";

export const CONTRACT_STAGE_LABELS = ["계약서 올리기", "조건 확인", "반영 결과"] as const;

/** 계약서 항목별 더하기 버튼. 원 단위 칸에는 두지 않는다 */
const FIELD_INCREMENTS: Record<string, readonly Increment[]> = {
  // 상가 보증금은 억 단위가 흔해 큰 금액 버튼에 +1억원을 더 둔다
  deposit: [...INC.largeMan, { label: "+1억원", amount: 10000 }],
  rent: INC.monthlyMan,
  mgmt: INC.monthlyMan,
  raise: INC.pct,
  restore: INC.largeMan,
  penalty: INC.monthlyMan,
};

/** 하단 고정 영역의 주 버튼 (조건 검토하기) */
const PRIMARY_ACTION_CLASS =
  "flex min-h-12 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-primary px-3 text-center font-extrabold whitespace-nowrap max-[359px]:text-sm text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-muted disabled:text-ink-300";

const INPUT_CLASS =
  "h-12 w-full rounded-2xl border border-line-strong bg-secondary px-4 text-right text-base font-bold text-foreground placeholder:font-medium placeholder:text-ink-300 focus:border-brand-light focus:outline-none";

/** 계약 기간 빠른 버튼 */
const PERIOD_YEARS = [1, 2, 3] as const;

/** 칸 이름이 '월세 부가세'라 칩은 짧게 쓴다. 모름은 빈 값이고 저장(A17)하면 null 이다 */
const VAT_OPTIONS = [
  { value: "포함", label: "포함" },
  { value: "별도", label: "별도" },
  { value: "", label: UNKNOWN_LABEL },
] as const;

/** 읽지 못했거나 신뢰도가 낮아 직접 확인해 채워야 하는 칸 */
const isLow = (field: ContractField) =>
  Boolean(field.needsInput) || (!field.confUnknown && field.conf < LOW_CONFIDENCE);

/** 조건 키가 든 카드. 확인이 빠진 칸으로 데려갈 때 쓴다 (buildTermsRequest 의 field) */
export function termCardElement(key: string | null): HTMLElement | null {
  if (key === null || typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(`[data-term-keys~="${CSS.escape(key)}"]`);
}

/**
 * 계약서 없이 직접 입력하는 모드(FE-01). 읽어 온 값이 아니라서 신뢰도와 원문 근거를 보여 주지 않는다.
 * 칸마다 prop 을 내려보내지 않으려고 컨텍스트로 둔다
 */
const ManualContext = createContext(false);

export type ContractFieldsUpdate = (previous: ContractField[]) => ContractField[];

/**
 * S07 조건 확인. 추출값을 원문 근거와 비교해 고친다. 항목마다 체크하지 않고, 저장(반영)할 때 값이 있는 항목을
 * 모두 확인한 것으로 본다(SCRUM-312). 월세·계약 기간이 비었거나 값이 틀리면 저장 전에 그 칸으로 데려간다.
 */
export function ContractTermsForm({
  fields,
  onChange,
  error,
  submitLabel,
  submitting = false,
  onSubmit,
  confirmSave,
  backLabel,
  onBack,
  manual = false,
}: {
  fields: readonly ContractField[];
  onChange: (update: ContractFieldsUpdate) => void;
  error: ReactNode;
  submitLabel: string;
  submitting?: boolean;
  /** 값이 있는 항목을 모두 확인한 조건. 저장 검사(A17 과 같은 규칙)를 통과한 값만 넘긴다 */
  onSubmit: (confirmed: ContractField[]) => void;
  /**
   * 있으면 저장 전에 확인 팝업을 띄운다(올린 계약의 A17 저장). `resaving` 이면 이전 반영 결과가 지워진다고 알린다.
   * 예시 계약서는 저장하지 않고, 사용법 안내가 이 버튼 다음 단계로 바로 넘어가므로 쓰지 않는다
   */
  confirmSave?: { resaving: boolean };
  backLabel: string;
  onBack: () => void;
  /** 계약서 없이 직접 입력한 조건이다. 신뢰도·원문 근거 표시와 원문 안내 문구를 뺀다 */
  manual?: boolean;
}) {
  const patchField = (key: string, patch: Partial<ContractField>) =>
    onChange((previous) => previous.map((field) => (field.key === key ? { ...field, ...patch } : field)));
  /** 확인 팝업에 올린 조건. 팝업에서 저장하면 이 값을 넘긴다 */
  const [pending, setPending] = useState<ContractField[] | null>(null);
  // 저장할 A17 본문 그대로 요약해, 팝업에 보이는 값과 저장되는 값이 같다
  const pendingSummary = pending ? termsConfirmSummary(buildTermsRequest(pending).body?.terms ?? []) : [];

  // 읽어 온 계약은 확인이 필요한 항목을 위로 올려 먼저 보여 준다 (SCRUM-380)
  const cards = termCards(fields);
  const lowCards = manual ? [] : cards.filter((card) => card.some(isLow));
  const sections =
    lowCards.length === 0
      ? [{ title: null, cards }]
      : [
          { title: `확인이 필요한 항목 ${lowCards.length}개`, cards: lowCards },
          { title: "자동으로 읽은 항목", cards: cards.filter((card) => !lowCards.includes(card)) },
        ].filter((section) => section.cards.length > 0);

  const submit = () => {
    const { confirmed, error: invalid, field } = termsToSave(fields);
    if (!confirmed) {
      // 팝업을 띄우기 전에 빠지거나 틀린 칸으로 데려간다 (A17 의 422 terms_incomplete 를 막는다)
      alertAt(termCardElement(field), invalid);
      return;
    }
    if (confirmSave) setPending(confirmed);
    else onSubmit(confirmed);
  };

  return (
    <ManualContext.Provider value={manual}>
      <MascotTip>
        {manual
          ? "계약서를 보면서 알고 있는 조건만 적어 주세요. 월세와 계약 기간은 꼭 채워야 하고, 모르는 칸은 비워 둬도 돼요."
          : "신뢰도가 낮은 값은 비워 뒀어요. 원문을 보고 틀리거나 빈 값을 고쳐 주세요. 월세와 계약 기간은 꼭 채워야 해요."}
      </MascotTip>

      <fieldset disabled={submitting} className="min-w-0">
        {sections.map((section) => (
          <section key={section.title ?? "all"} className="space-y-2 not-first:mt-5">
            {section.title && <h3 className="text-sm font-extrabold text-foreground">{section.title}</h3>}
            <ul className="space-y-3">
              {section.cards.map((card, index) => {
                const [first] = card;
                if (!first) return null;
                const low = card.some(isLow);
                return (
                  <Reveal
                    as="li"
                    key={first.key}
                    delay={index * 50}
                    dataset={{ "term-keys": card.map((field) => field.key).join(" ") }}
                    className={cn(
                      "rounded-2xl border p-4",
                      low ? "border-warning-line bg-warning-soft" : "border-border",
                    )}
                  >
                    {first.kind === "date" ? (
                      <PeriodField card={card} onPatch={patchField} />
                    ) : (
                      <TermField field={first} onPatch={(patch) => patchField(first.key, patch)} />
                    )}
                  </Reveal>
                );
              })}
            </ul>
          </section>
        ))}
      </fieldset>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-destructive-line bg-destructive-soft px-4 py-3 text-sm font-semibold text-destructive-700"
        >
          {error}
        </div>
      )}

      <StickyActions surface="page">
        <div className="flex gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onBack}
            className="flex min-h-12 shrink-0 items-center justify-center gap-0.5 rounded-2xl border border-input bg-card pr-4 pl-3 font-bold whitespace-nowrap text-ink-600 max-[359px]:pr-3 max-[359px]:pl-2 max-[359px]:text-sm"
          >
            <ChevronLeft className="size-5 shrink-0" aria-hidden="true" />
            {backLabel}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={submit}
            data-coach="contract-terms-submit"
            className={PRIMARY_ACTION_CLASS}
          >
            <ClipboardCheck className="size-4 shrink-0 max-[359px]:hidden" aria-hidden="true" />
            {/* 버튼 글자는 줄바꿈하지 않는다. 좁은 화면에서 넘치면 말줄임으로 끝낸다(두 줄이 되면 버튼이 깨져 보였다) */}
            <span className="min-w-0 truncate">{submitLabel}</span>
          </button>
        </div>
      </StickyActions>

      {/*
        검토하는 동안: 좁은 버튼 안이 아니라 화면 전체를 흰 막(70%)으로 덮고 정가운데에 마스코트를 띄운다.
        지도 매장 로딩과 같은 모양이다. 헤더·하단 탭(z-40)보다 위에 둔다. 덮개는 바로 깔려 누름을 막고,
        빨리 끝나면 깜빡이지 않게 0.3초 뒤에 보이기 시작한다(data-loader-delay)
      */}
      {submitting &&
        createPortal(
          <div
            data-loader-delay=""
            className="fixed inset-0 z-[60] flex items-center justify-center bg-white/70 backdrop-blur-sm"
          >
            <MascotLoader instant motion="walk" message="계약 조건을 검토하는 중이에요…" />
          </div>,
          document.body,
        )}

      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => {
          // 취소·바깥 누르기·뒤로 가기로 닫으면 아무것도 저장하지 않는다
          if (!open) setPending(null);
        }}
      >
        {/* 창업진단의 진단 전 최종 확인(SCRUM-247)과 같은 모양. 값 요약이 들어가 넓게 두고, 아주 작은 화면에서만 요약 칸 안에서 스크롤한다 */}
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogIcon>
              <ClipboardCheck />
            </AlertDialogIcon>
            <AlertDialogTitle>이 값으로 검토할까요?</AlertDialogTitle>
            {confirmSave?.resaving ? (
              <AlertDialogDescription className="flex gap-2 rounded-2xl border border-warning-line bg-warning-soft px-3 py-2 text-left text-[13px] text-warning-700 sm:text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  <b>다시 저장하면 이전에 계산한 손익 반영 결과는 지워져요.</b> 계약서 원문과 같은지 확인해 주세요.
                </span>
              </AlertDialogDescription>
            ) : (
              <AlertDialogDescription>
                {manual ? "입력한 값이 맞는지" : "계약서 원문과 같은지"} 마지막으로 확인해 주세요. ‘{NOT_ENTERED}’
                항목은 저장하지 않아요.
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <DiagnosisInputSummary className="min-h-0 overflow-y-auto" groups={pendingSummary} />
          <AlertDialogFooter>
            <AlertDialogCancel>수정하기</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const confirmed = pending;
                setPending(null);
                if (confirmed) onSubmit(confirmed);
              }}
            >
              이대로 검토하기
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ManualContext.Provider>
  );
}

function ConfidenceBadge({ field }: { field: ContractField }) {
  const manual = useContext(ManualContext);
  const low = isLow(field);
  if (manual) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap tabular-nums",
        low
          ? "bg-warning-soft text-warning-700"
          : field.confUnknown
            ? "bg-muted text-ink-500"
            : "bg-success-soft text-success-700",
      )}
    >
      {field.confUnknown ? "신뢰도 정보 없음" : `신뢰도 ${Math.round(field.conf * 100)}%`}
      {low && " · 직접 입력"}
    </span>
  );
}

const evidenceOf = (field: ContractField) =>
  field.src ? `원문${field.page ? ` ${field.page}쪽` : ""}: “${field.src}”` : "원문 근거 없음";

/** 달력 연도 드롭다운의 범위. 계약 시작·종료일이 들어갈 만큼 앞뒤로 둔다 */
const CALENDAR_YEARS_BEFORE = 10;
const CALENDAR_YEARS_AFTER = 15;

/**
 * 날짜 입력 칸. 숫자 8자리를 직접 칠 수 있고, 칸을 누르면 그 아래에 달력이 뜬다.
 * 달력에서 날짜를 고르면 숫자로 친 것과 같은 `YYYY-MM-DD`가 들어가고 달력은 바로 닫힌다.
 * 칸에 날짜가 있으면 그 달을, 없으면 `fallback`(종료일이면 시작일) 달을, 그것도 없으면 이번 달을 연다.
 * 달력이 떠도 포커스는 칸에 남아 키보드로 계속 칠 수 있고, 날짜를 다 치면 닫힌다
 */
function DateField({
  id,
  value,
  fallback,
  describedBy,
  invalid,
  onChange,
}: {
  id: string;
  value: string;
  fallback?: string;
  describedBy?: string;
  invalid: boolean;
  onChange: (date: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = dateFromInput(value);
  const thisYear = new Date().getFullYear();

  const type = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const typed = input.value.slice(0, input.selectionStart ?? input.value.length).replace(/\D/g, "").length;
    const next = formatDateInput(input.value);
    // 중간을 고칠 때 커서가 끝으로 밀리지 않게, 커서 앞의 숫자 수가 같은 자리에 둔다
    const caret = typed + (typed > 4 ? 1 : 0) + (typed > 6 ? 1 : 0);
    input.value = next;
    input.setSelectionRange(caret, caret);
    onChange(next);
    if (dateFromInput(next)) setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          placeholder="숫자 8자리"
          onChange={type}
          onClick={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Tab") setOpen(false);
          }}
          aria-haspopup="dialog"
          aria-describedby={describedBy}
          aria-invalid={invalid ? true : undefined}
          aria-required
          className={cn(
            INPUT_CLASS,
            // 날짜는 길이가 같아 가운데 두고, 좌우 여백을 같게 한다(오른쪽 정렬이면 375px 2열에서 오른쪽이 붙어 보인다)
            "min-w-0 px-2 text-center tabular-nums",
            invalid && "border-destructive focus:border-destructive",
          )}
        />
      </PopoverAnchor>
      <PopoverContent
        align="center"
        className="w-auto p-0"
        // 칸에 포커스를 둔 채 달력만 띄운다. 칸을 다시 눌러도 닫혔다 열리지 않는다
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (event.target === inputRef.current) event.preventDefault();
        }}
      >
        <Calendar
          mode="single"
          captionLayout="dropdown"
          startMonth={new Date(thisYear - CALENDAR_YEARS_BEFORE, 0)}
          endMonth={new Date(thisYear + CALENDAR_YEARS_AFTER, 11)}
          selected={selected}
          defaultMonth={selected ?? dateFromInput(fallback ?? "")}
          onSelect={(date) => {
            // 고른 날을 다시 누르면 선택이 풀리는데, 칸은 그대로 두고 닫기만 한다(지우기는 숫자 칸에서 한다)
            if (date) onChange(inputFromDate(date));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** 계약 기간 카드. 시작일·종료일을 한 번에 확인하고, 계산한 기간은 제목 옆에 보여 준다 */
function PeriodField({
  card,
  onPatch,
}: {
  card: readonly ContractField[];
  onPatch: (key: string, patch: Partial<ContractField>) => void;
}) {
  const baseId = useId();
  const manual = useContext(ManualContext);
  const titleId = `${baseId}-title`;
  const [first] = card;
  if (!first) return null;
  const start = card.find((field) => field.key === "start")?.input ?? "";
  const end = card.find((field) => field.key === "end")?.input ?? "";
  const period = contractPeriod(start, end);
  const problem = periodProblem(start, end);
  // 두 날짜의 신뢰도와 근거가 같으면 한 번만 보여 준다
  const shared = card.every(
    (field) =>
      field.conf === first.conf &&
      field.confUnknown === first.confUnknown &&
      isLow(field) === isLow(first) &&
      evidenceOf(field) === evidenceOf(first),
  );
  // 직접 입력에는 원문 근거가 없어 연결할 안내 문구도 없다
  const hintIdOf = (field: ContractField) => (manual ? undefined : `${baseId}-${shared ? "period" : field.key}-hint`);
  const shortName = (field: ContractField) => (field.key === "start" ? "시작일" : "종료일");

  return (
    <div role="group" aria-labelledby={titleId}>
      <div className="mb-1.5 flex min-h-8 flex-wrap items-center gap-1.5">
        <RequiredMark />
        <span id={titleId} className="text-base font-bold text-ink-700">
          계약 기간
        </span>
        {period && (
          <span
            role="status"
            className="inline-flex items-center justify-center rounded-full bg-primary-soft px-2 py-0.5 text-xs font-bold whitespace-nowrap text-brand tabular-nums"
          >
            {formatPeriod(period)}
          </span>
        )}
        {shared && <ConfidenceBadge field={first} />}
      </div>

      {/* 375px 보다 좁으면 16px 날짜가 한 줄에 둘 들어가지 않아 위아래로 둔다 */}
      <div className="grid grid-cols-1 items-end gap-x-1 gap-y-2 min-[375px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        {card.map((field, index) => (
          <Fragment key={field.key}>
            {index > 0 && (
              <span aria-hidden="true" className="hidden h-12 items-center text-ink-400 min-[375px]:flex">
                ~
              </span>
            )}
            <Labeled
              sub
              label={
                <>
                  <span className="sr-only">계약 </span>
                  {shortName(field)}
                </>
              }
            >
              {(id) => (
                <DateField
                  id={id}
                  value={field.input}
                  fallback={field.key === "end" ? start : undefined}
                  describedBy={hintIdOf(field)}
                  invalid={problem !== null}
                  onChange={(date) => onPatch(field.key, { input: date })}
                />
              )}
            </Labeled>
          </Fragment>
        ))}
      </div>

      {/* 금액 칸의 더하기 버튼과 같은 모양. 시작일부터 센 종료일을 넣는다 */}
      <div className="mt-2 flex justify-end gap-1" role="group" aria-label="시작일 기준으로 종료일 넣기">
        {PERIOD_YEARS.map((years) => {
          const target = endDateAfter(start, years);
          const selected = target !== null && target === end;
          return (
            <button
              type="button"
              key={years}
              disabled={target === null}
              aria-pressed={selected}
              onClick={() => target && onPatch("end", { input: target })}
              className={cn(
                SMALL_TAP,
                "h-7 min-w-11 rounded-full px-2.5 text-xs font-bold tabular-nums transition-colors before:-inset-y-2 disabled:bg-muted disabled:text-ink-300",
                selected ? "bg-primary text-primary-foreground" : "bg-primary-soft text-brand",
              )}
            >
              {years}년
            </button>
          );
        })}
      </div>

      {problem && (
        <p role="alert" className="mt-1.5 text-right text-sm font-semibold text-destructive">
          {problem}
        </p>
      )}
      {manual ? null : shared ? (
        <p id={hintIdOf(first)} className="mt-1.5 text-right text-xs text-ink-400">
          {evidenceOf(first)}
        </p>
      ) : (
        card.map((field) => (
          <div key={field.key} id={hintIdOf(field)} className="mt-2 text-right text-xs text-ink-400">
            <p className="mb-1 flex flex-wrap items-center justify-end gap-1.5">
              <span className="font-bold text-ink-600">{shortName(field)}</span>
              <ConfidenceBadge field={field} />
            </p>
            <p>{evidenceOf(field)}</p>
          </div>
        ))
      )}
    </div>
  );
}

function TermField({ field, onPatch }: { field: ContractField; onPatch: (patch: Partial<ContractField>) => void }) {
  const manual = useContext(ManualContext);
  const required = REQUIRED_FIELD_KEYS.includes(field.key);
  const badge = <ConfidenceBadge field={field} />;
  const evidence = manual ? undefined : evidenceOf(field);
  // 빈칸의 기본 표시 "0"은 읽은 값처럼 보여서 대신 적는 글
  const placeholder = manual
    ? field.kind === "termination"
      ? "정한 금액 없음"
      : "알고 있으면 입력"
    : field.kind === "termination" && !isLow(field)
      ? "정한 금액 없음"
      : "원문 보고 입력";
  const detail = field.detail ?? {};
  const patchDetail = (patch: ContractFieldDetail) => onPatch({ detail: { ...detail, ...patch } });

  if (field.numeric) {
    return (
      <NumberField
        label={field.label}
        unit={field.unit}
        value={field.input}
        onChange={(input) => onPatch({ input })}
        required={required}
        badge={badge}
        increments={field.unit === "원" ? undefined : FIELD_INCREMENTS[field.key]}
        placeholder={placeholder}
        // 만원 칸은 벗어나면 반올림해 보여 줘서, 소수가 있으면 적은 값을 그대로 알려 준다
        note={field.unit === "만원" && field.input.includes(".") ? `적은 값 ${field.input}만원` : undefined}
        hint={evidence}
      >
        {field.kind === "termination" && (
          <>
            {/* 손익 계산에 쓰는 값이라 접지 않는다 */}
            <div className="mt-3 text-left">
              <YesNoChoice
                label="위약금에 남은 월세·관리비 포함"
                yes="포함"
                no="별도"
                value={detail.coversRent ?? ""}
                onChange={(coversRent) => patchDetail({ coversRent })}
                unknown
              />
            </div>
            <OptionalDetail name="세부 조건" summary={detailSummary(field)}>
              <YesNoChoice
                label="중도해지 가능 여부"
                yes="가능"
                no="불가"
                value={detail.allowed ?? ""}
                onChange={(allowed) => patchDetail({ allowed })}
                unknown
              />
              <Labeled label="해지 통보 기간 (개월)">
                {(id) => (
                  <input
                    id={id}
                    type="text"
                    inputMode="numeric"
                    value={detail.noticeMonths ?? ""}
                    onChange={(event) => patchDetail({ noticeMonths: sanitizeNumber(event.target.value) })}
                    className={INPUT_CLASS}
                  />
                )}
              </Labeled>
            </OptionalDetail>
          </>
        )}
        {field.kind === "restoration" && (
          <OptionalDetail name="원상복구 범위" summary={detailSummary(field)}>
            {/* 바로 위의 접기 버튼이 제목이라 라벨을 한 번 더 보여 주지 않는다 */}
            <textarea
              aria-label="원상복구 범위"
              rows={2}
              maxLength={MAX_SCOPE_LENGTH}
              value={detail.scope ?? ""}
              onChange={(event) => patchDetail({ scope: event.target.value })}
              className="w-full rounded-2xl border border-line-strong bg-secondary px-4 py-3 text-base text-foreground focus:border-brand-light focus:outline-none"
            />
          </OptionalDetail>
        )}
      </NumberField>
    );
  }

  return (
    <div>
      <Labeled group={field.kind === "vat"} label={field.label} badge={badge} required={required} hint={evidence}>
        {(id, hintId, labelId) =>
          field.kind === "vat" ? (
            <ChipRadio
              options={VAT_OPTIONS}
              value={field.input}
              onChange={(input) => onPatch({ input })}
              labelledBy={labelId}
              describedBy={hintId}
            />
          ) : (
            <input
              id={id}
              type="text"
              value={field.input}
              placeholder={placeholder}
              onChange={(event) => onPatch({ input: event.target.value })}
              aria-describedby={hintId}
              aria-required={required || undefined}
              className={INPUT_CLASS}
            />
          )
        }
      </Labeled>
    </div>
  );
}

/** 손익 계산에 쓰지 않는 세부 조건. 읽은 값은 한 줄로 보여 주고, 펼치면 입력 칸이 대신한다 */
function OptionalDetail({ name, summary, children }: { name: string; summary: string | null; children: ReactNode }) {
  return (
    <div className="mt-2 text-right [&:has(details[open])>p]:hidden">
      {summary && <p className="text-sm break-words text-ink-700">{summary}</p>}
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center justify-end text-sm font-bold text-primary">
          {`${name} ${summary ? "고치기" : "적기"} (선택)`}
        </summary>
        <div className="space-y-3 pb-1 text-left">{children}</div>
      </details>
    </div>
  );
}

function RequiredMark() {
  return (
    <span className="inline-flex h-5 items-center rounded-full border border-primary bg-primary px-1.5 text-xs leading-none font-bold text-primary-foreground">
      필수
    </span>
  );
}

/**
 * NumberField 와 같은 모양의 라벨 줄과 원문 근거. `sub` 는 카드 제목 아래의 작은 라벨이고,
 * `group` 은 입력 칸이 아니라 버튼 묶음의 이름이다.
 */
function Labeled({
  label,
  badge,
  required,
  hint,
  sub,
  group,
  children,
}: {
  label: ReactNode;
  badge?: ReactNode;
  required?: boolean;
  hint?: string;
  sub?: boolean;
  group?: boolean;
  children: (id: string, hintId: string | undefined, labelId: string) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const labelId = `${id}-label`;
  const Name = group ? "span" : "label";
  return (
    <div>
      <div className={cn("flex flex-wrap items-center gap-1.5", sub ? "mb-1" : "mb-1.5 min-h-8")}>
        {required && <RequiredMark />}
        <Name
          id={labelId}
          htmlFor={group ? undefined : id}
          className={cn("font-bold text-ink-700", sub ? "text-sm" : "text-base")}
        >
          {label}
        </Name>
        {badge}
      </div>
      {children(id, hintId, labelId)}
      {hint && (
        <p id={hintId} className="mt-1.5 text-right text-xs text-ink-400">
          {hint}
        </p>
      )}
    </div>
  );
}

/**
 * 계약 조건 확인(S07)에서 셋 중 하나를 고르는 칩 (SCRUM-326). 빈 값은 '모름' 칩이 고른 것으로 보이고, 해제 동작은 없다.
 * 같은 너비 3칸에 글자를 가운데 둔다. 화살표 키 이동·읽기는 네이티브 라디오가 맡는다.
 */
function ChipRadio<T extends string>({
  options,
  value,
  onChange,
  labelledBy,
  describedBy,
}: {
  options: readonly { value: T; label: string }[];
  value: string;
  onChange: (value: T) => void;
  labelledBy: string;
  describedBy?: string;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="grid grid-cols-3 gap-2"
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <label
            key={option.label}
            className={cn(
              "relative flex min-h-11 min-w-0 cursor-pointer items-center justify-center rounded-full border px-2 text-center text-sm whitespace-nowrap transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2",
              selected
                ? "border-primary bg-primary font-bold text-primary-foreground"
                : "border-input bg-card font-medium text-ink-600 hover:border-brand-light hover:text-brand",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={selected}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        );
      })}
    </div>
  );
}

/**
 * 둘 중 하나를 고르는 칩. 고른 칩을 다시 누르면 해제해 빈 값이 된다.
 * 둘이 가운데 정렬로 나란히 놓이고, 고른 칩은 색으로만 표시한다. 반영 결과(S08)의 종료 조건이 쓴다.
 */
function ChipChoice<T extends string>({
  options,
  value,
  onChange,
  labelledBy,
  describedBy,
}: {
  options: readonly { value: T; label: string }[];
  value: string;
  onChange: (value: T | "") => void;
  labelledBy: string;
  describedBy?: string;
}) {
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="flex flex-wrap justify-center gap-2"
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            type="button"
            key={option.value}
            aria-pressed={selected}
            onClick={() => onChange(selected ? "" : option.value)}
            className={cn(
              "min-h-11 min-w-20 rounded-full border px-4 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none",
              selected
                ? "border-primary bg-primary font-bold text-primary-foreground"
                : "border-input bg-card font-medium text-ink-600 hover:border-brand-light hover:text-brand",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 예·아니오 고르기. 아무것도 고르지 않으면 모름이다. 반영 결과(S08)의 종료 조건도 같이 쓴다.
 * `unknown` 이면 '모름' 칩을 함께 보여 셋 중 하나를 고른다(S07). 없으면 지금처럼 다시 눌러 해제한다(S08).
 */
export function YesNoChoice({
  label,
  yes,
  no,
  value,
  onChange,
  unknown,
}: {
  label: string;
  yes: string;
  no: string;
  value: YesNo;
  onChange: (value: YesNo) => void;
  unknown?: boolean;
}) {
  return (
    <Labeled group label={label}>
      {(_id, _hintId, labelId) =>
        unknown ? (
          <ChipRadio
            options={[
              { value: "yes", label: yes },
              { value: "no", label: no },
              { value: "", label: UNKNOWN_LABEL },
            ]}
            value={value}
            onChange={onChange}
            labelledBy={labelId}
          />
        ) : (
          <ChipChoice
            options={[
              { value: "yes", label: yes },
              { value: "no", label: no },
            ]}
            value={value}
            onChange={onChange}
            labelledBy={labelId}
          />
        )
      }
    </Labeled>
  );
}
