"use client";

import { Calculator } from "lucide-react";
import type { ReactNode } from "react";

import { YesNoChoice } from "@/components/screens/contract-terms-form";
import { INC, NumberField } from "@/components/screens/number-field";
import { MascotSpinner } from "@/components/mascot";
import { MAX_EXIT_MONTH, type ExitForm, type ExitFormErrors } from "@/lib/contract-apply";
import { cn } from "@/lib/utils";

/** 만원 칸은 벗어나면 반올림해 보여 줘서, 소수가 있으면 적은 값을 그대로 알려 준다 */
const decimalNote = (value: string) => (value.includes(".") ? `적은 값 ${value}만원` : undefined);

/** S08 종료 조건 입력 (A18 `exit`). 금액과 포함 여부를 비우면 확인한 계약값을 쓴다 */
export function ContractExitForm({
  title,
  form,
  errors,
  failure,
  submitting,
  disabled = false,
  submitLabel,
  secondary = false,
  onChange,
  onSubmit,
}: {
  title: string;
  form: ExitForm;
  errors: ExitFormErrors;
  /** 계산 요청이 실패한 이유 */
  failure: ReactNode;
  submitting: boolean;
  /** 다른 작업(계약 삭제) 중이라 입력과 계산을 막는다 */
  disabled?: boolean;
  submitLabel: string;
  /** 이미 계산한 뒤의 `다시 계산하기`처럼 꼭 눌러야 하는 행동이 아닐 때 보조 버튼으로 보여 준다 */
  secondary?: boolean;
  onChange: (patch: Partial<ExitForm>) => void;
  onSubmit: () => void;
}) {
  return (
    <section className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-sm">
      <h2 className="font-extrabold text-foreground">{title}</h2>
      <fieldset disabled={submitting || disabled} className="min-w-0 space-y-4">
        <NumberField
          label="종료 시점 (개업 후)"
          unit="개월"
          required
          value={form.month}
          onChange={(month) => onChange({ month })}
          increments={INC.months}
          max={MAX_EXIT_MONTH}
          placeholder="예: 12"
          error={errors.month}
        />
        <NumberField
          label="종료 후 남은 의무 기간"
          unit="개월"
          required
          value={form.obligationMonths}
          onChange={(obligationMonths) => onChange({ obligationMonths })}
          increments={INC.months}
          max={MAX_EXIT_MONTH}
          placeholder="예: 6"
          error={errors.obligationMonths}
        />
        <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-600">
          아래 세 칸은 비워 두면 확인한 계약값을 써요. 계약값도 없으면 금액은 0원으로 계산하고 가정에 적어요. 직접 적은
          값은 계약값보다 먼저 쓰고, 반영 전 손익에도 들어가요.
        </p>
        <NumberField
          label="원상복구비"
          unit="만원"
          optional
          value={form.restoration}
          onChange={(restoration) => onChange({ restoration })}
          increments={INC.largeMan}
          placeholder="비우면 계약값"
          note={decimalNote(form.restoration)}
          error={errors.restoration}
        />
        <NumberField
          label="위약금"
          unit="만원"
          optional
          value={form.penalty}
          onChange={(penalty) => onChange({ penalty })}
          increments={INC.largeMan}
          placeholder="비우면 계약값"
          note={decimalNote(form.penalty)}
          error={errors.penalty}
        />
        <YesNoChoice
          label="위약금에 남은 월세·관리비 포함"
          yes="포함"
          no="별도"
          value={form.coversRent}
          onChange={(coversRent) => onChange({ coversRent })}
        />
      </fieldset>
      {failure && (
        <div
          role="alert"
          className="rounded-2xl border border-destructive-line bg-destructive-soft px-4 py-3 text-sm font-semibold text-destructive-700"
        >
          {failure}
        </div>
      )}
      <button
        type="button"
        disabled={submitting || disabled}
        onClick={onSubmit}
        className={cn(
          "flex min-h-12 w-full items-center justify-center gap-1.5 rounded-2xl font-extrabold transition-colors disabled:cursor-not-allowed disabled:bg-muted disabled:text-ink-300",
          secondary
            ? "border border-input bg-card text-ink-700 hover:border-brand-light hover:text-brand"
            : "bg-primary text-primary-foreground hover:bg-primary-hover",
        )}
      >
        {submitting ? <MascotSpinner className="size-5" /> : <Calculator className="size-4" aria-hidden="true" />}
        {submitting ? "계산하는 중이에요…" : submitLabel}
      </button>
    </section>
  );
}
