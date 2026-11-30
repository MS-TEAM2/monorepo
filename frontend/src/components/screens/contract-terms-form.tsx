"use client";

import { ChevronLeft, ClipboardCheck } from "lucide-react";
import { useId, type ReactNode } from "react";

import { MascotTip } from "@/components/mascot";
import { Reveal } from "@/components/motion";
import { CheckCircle } from "@/components/screens/check-circle";
import { INC, NumberField, type Increment } from "@/components/screens/number-field";
import {
  contractPeriod,
  formatPeriod,
  hasFieldValue,
  isConfirmed,
  LOW_CONFIDENCE,
  MAX_SCOPE_LENGTH,
  REQUIRED_FIELD_KEYS,
} from "@/lib/contract-terms";
import type { ContractField, ContractFieldDetail, YesNo } from "@/lib/mock/startup/types";
import { sanitizeNumber } from "@/lib/number-input";
import { cn } from "@/lib/utils";

export const CONTRACT_STAGE_LABELS = ["계약서 올리기", "조건 확인", "반영 결과"] as const;

/** 계약서 항목별 더하기 버튼. 원 단위 칸에는 두지 않는다 */
const FIELD_INCREMENTS: Record<string, readonly Increment[]> = {
  deposit: INC.largeMan,
  rent: INC.monthlyMan,
  mgmt: INC.monthlyMan,
  raise: INC.pct,
  restore: INC.largeMan,
};

const INPUT_CLASS =
  "h-12 w-full rounded-2xl border border-line-strong bg-secondary px-4 text-right text-base font-bold text-foreground placeholder:font-medium placeholder:text-ink-300 focus:border-brand-light focus:outline-none";

export type ContractFieldsUpdate = (previous: ContractField[]) => ContractField[];

/** S07 조건 확인. 추출값을 원문 근거와 비교해 고치고, 체크한 조건만 확인한 것으로 본다 */
export function ContractTermsForm({
  fields,
  onChange,
  error,
  submitLabel,
  submitting = false,
  onSubmit,
  backLabel,
  onBack,
}: {
  fields: readonly ContractField[];
  onChange: (update: ContractFieldsUpdate) => void;
  error: ReactNode;
  submitLabel: string;
  submitting?: boolean;
  onSubmit: () => void;
  backLabel: string;
  onBack: () => void;
}) {
  const patchField = (key: string, patch: Partial<ContractField>) =>
    onChange((previous) => previous.map((field) => (field.key === key ? { ...field, ...patch } : field)));
  const valueOf = (key: string) => fields.find((field) => field.key === key)?.input ?? "";
  const start = valueOf("start");
  const end = valueOf("end");
  const period = contractPeriod(start, end);

  return (
    <>
      <MascotTip>
        신뢰도가 낮은 값은 비워 뒀어요. 원문을 보고 채운 뒤 <strong className="font-bold">이 값 확인함</strong>을 체크해
        주세요. 월세·시작일·종료일은 꼭 확인해야 해요.
      </MascotTip>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={submitting}
          onClick={() => onChange((previous) => previous.map((field) => ({ ...field, ok: hasFieldValue(field) })))}
          className="min-h-11 rounded-xl border border-brand-200 bg-primary-soft px-3 text-sm font-bold text-primary hover:bg-brand-100"
        >
          값 있는 항목 모두 확인
        </button>
      </div>

      <fieldset disabled={submitting} className="min-w-0">
        <ul className="space-y-3">
          {fields.map((field, index) => {
            const low = field.needsInput || (!field.confUnknown && field.conf < LOW_CONFIDENCE);
            return (
              <Reveal
                as="li"
                key={field.key}
                delay={index * 50}
                className={cn(
                  "rounded-2xl border p-4",
                  low ? "border-warning-line bg-warning-soft" : field.ok ? "border-success-line" : "border-border",
                )}
              >
                <TermField field={field} low={low} onPatch={(patch) => patchField(field.key, patch)}>
                  {field.key === "end" && (
                    <p className="mt-2 text-right text-sm font-bold text-ink-700">
                      {period
                        ? `계약 기간 ${formatPeriod(period)} (시작일·종료일로 계산)`
                        : start && end
                          ? "종료일은 시작일보다 뒤여야 해요."
                          : "시작일과 종료일을 넣으면 계약 기간을 계산해요."}
                    </p>
                  )}
                </TermField>
              </Reveal>
            );
          })}
        </ul>
      </fieldset>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-destructive-line bg-destructive-soft px-4 py-3 text-sm font-semibold text-destructive-700"
        >
          {error}
        </div>
      )}

      <div className="space-y-2">
        <p className="text-right text-sm text-ink-500 tabular-nums">
          {fields.length}개 중 <strong className="text-primary">{fields.filter(isConfirmed).length}개</strong> 확인
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onBack}
            className="flex min-h-12 items-center justify-center gap-1 rounded-2xl border border-input bg-card px-4 font-bold text-ink-600"
          >
            <ChevronLeft className="size-5" aria-hidden="true" />
            {backLabel}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onSubmit}
            className="flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-muted disabled:text-ink-300"
          >
            <ClipboardCheck className="size-4" aria-hidden="true" />
            {submitting ? "저장하는 중이에요…" : submitLabel}
          </button>
        </div>
      </div>
    </>
  );
}

function TermField({
  field,
  low,
  onPatch,
  children,
}: {
  field: ContractField;
  low: boolean;
  onPatch: (patch: Partial<ContractField>) => void;
  children?: ReactNode;
}) {
  const required = REQUIRED_FIELD_KEYS.includes(field.key);
  const badge = (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-xs font-bold tabular-nums",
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
  const evidence = field.src ? `원문${field.page ? ` ${field.page}쪽` : ""}: “${field.src}”` : "원문 근거 없음";
  // 빈칸의 기본 표시 "0"은 읽은 값처럼 보여서 무엇을 할지 적는다
  const placeholder = field.kind === "termination" && !low ? "정한 금액이 없으면 비움" : "원문 보고 입력";
  const confirm = <ConfirmCheck checked={field.ok} onChange={(ok) => onPatch({ ok })} />;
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
          <div className="mt-3 space-y-3 text-left">
            <YesNoSelect
              label="중도해지 가능 여부"
              yes="가능"
              no="불가"
              value={detail.allowed ?? ""}
              onChange={(allowed) => patchDetail({ allowed })}
            />
            <Labeled label="해지 통보 기간 (개월)">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  inputMode="numeric"
                  value={detail.noticeMonths ?? ""}
                  placeholder="모르면 비워 두세요"
                  onChange={(event) => patchDetail({ noticeMonths: sanitizeNumber(event.target.value) })}
                  className={INPUT_CLASS}
                />
              )}
            </Labeled>
            <YesNoSelect
              label="위약금에 남은 월세·관리비 포함"
              yes="포함"
              no="별도"
              value={detail.coversRent ?? ""}
              onChange={(coversRent) => patchDetail({ coversRent })}
            />
          </div>
        )}
        {field.kind === "restoration" && (
          <div className="mt-3 text-left">
            <Labeled label="원상복구 범위">
              {(id) => (
                <textarea
                  id={id}
                  rows={2}
                  maxLength={MAX_SCOPE_LENGTH}
                  value={detail.scope ?? ""}
                  placeholder="모르면 비워 두세요"
                  onChange={(event) => patchDetail({ scope: event.target.value })}
                  className="w-full rounded-2xl border border-line-strong bg-secondary px-4 py-3 text-base text-foreground placeholder:text-ink-300 focus:border-brand-light focus:outline-none"
                />
              )}
            </Labeled>
          </div>
        )}
        {confirm}
      </NumberField>
    );
  }

  return (
    <div>
      <Labeled label={field.label} badge={badge} required={required} hint={evidence}>
        {(id, hintId) =>
          field.kind === "vat" ? (
            <select
              id={id}
              value={field.input}
              onChange={(event) => onPatch({ input: event.target.value })}
              aria-describedby={hintId}
              className={INPUT_CLASS}
            >
              <option value="">골라 주세요</option>
              <option value="포함">월세에 포함</option>
              <option value="별도">월세와 별도</option>
            </select>
          ) : (
            <input
              id={id}
              type={field.kind === "date" ? "date" : "text"}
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
      {children}
      <div className="text-right">{confirm}</div>
    </div>
  );
}

/** NumberField 와 같은 모양의 라벨 줄과 원문 근거 */
function Labeled({
  label,
  badge,
  required,
  hint,
  children,
}: {
  label: string;
  badge?: ReactNode;
  required?: boolean;
  hint?: string;
  children: (id: string, hintId: string | undefined) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div>
      <div className="mb-1.5 flex min-h-8 flex-wrap items-center gap-1.5">
        {required && (
          <span className="inline-flex h-5 items-center rounded-full border border-primary bg-primary px-1.5 text-xs leading-none font-bold text-primary-foreground">
            필수
          </span>
        )}
        <label htmlFor={id} className="text-base font-bold text-ink-700">
          {label}
        </label>
        {badge}
      </div>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="mt-1.5 text-right text-xs text-ink-400">
          {hint}
        </p>
      )}
    </div>
  );
}

/** 모름·예·아니오 고르기. 반영 결과(S08)의 종료 조건도 같이 쓴다 */
export function YesNoSelect({
  label,
  yes,
  no,
  value,
  onChange,
}: {
  label: string;
  yes: string;
  no: string;
  value: YesNo;
  onChange: (value: YesNo) => void;
}) {
  return (
    <Labeled label={label}>
      {(id) => (
        <select
          id={id}
          value={value}
          onChange={(event) => {
            const next = event.target.value;
            onChange(next === "yes" || next === "no" ? next : "");
          }}
          className={INPUT_CLASS}
        >
          <option value="">모름</option>
          <option value="yes">{yes}</option>
          <option value="no">{no}</option>
        </select>
      )}
    </Labeled>
  );
}

/** 칸 아래 오른쪽의 "이 값 확인함" 체크 */
function ConfirmCheck({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="sr-only" />
      <CheckCircle checked={checked} />
      <span className={cn("text-sm font-bold", checked ? "text-primary" : "text-ink-600")}>이 값 확인함</span>
    </label>
  );
}
