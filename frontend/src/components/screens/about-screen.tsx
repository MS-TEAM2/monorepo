"use client";

import type { ReactNode } from "react";

import { AccountSection } from "@/components/about-data/account-section";
import { DeleteMyData } from "@/components/about-data/delete-my-data";
import { PageShell } from "@/components/screens/page-shell";
import { useStartup } from "@/components/screens/startup-provider";
import { FORMULAS, PRIVACY_NOTES, type Formula } from "@/lib/data-status";

function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="bg-white rounded-[24px] border border-border shadow-sm p-5 space-y-3">
      <h3 id={id} className="text-base font-extrabold text-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

function BulletList({ items }: { items: readonly string[] }) {
  return (
    <ul className="list-disc pl-4 space-y-1 text-xs text-foreground">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/** 계산 방법 한 묶음. 항목 이름 아래에 식을 두고, 식은 더하는 조각 단위로만 줄을 바꾼다 */
export function FormulaBlock({ formula }: { formula: Formula }) {
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-secondary p-4">
      <p className="text-sm font-extrabold text-foreground">{formula.title}</p>
      {formula.items.length > 0 && (
        <dl className="space-y-3">
          {formula.items.map((item) => (
            <div key={item.label} className="space-y-1">
              <dt className="text-sm font-bold text-ink-700">{item.label}</dt>
              <dd className="flex flex-wrap gap-x-1.5 gap-y-0.5 text-sm leading-relaxed text-ink-600">
                <span className="text-ink-400" aria-hidden="true">
                  =
                </span>
                {item.expression.map((part) => (
                  <span key={part} className="whitespace-nowrap">
                    {part}
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {formula.notes.length > 0 && (
        <ul
          className={
            formula.items.length > 0
              ? "space-y-1 border-t border-border pt-3 text-xs leading-relaxed text-ink-500 break-keep"
              : "space-y-1.5 text-sm leading-relaxed text-ink-600 break-keep"
          }
        >
          {formula.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * S11 자료 기준 안내 (Notion 기획서 S11). 계산 방법과 개인정보 처리를 보여 준다.
 * 로그인 전에도 읽을 수 있고, 로그인하면 로그아웃·내 데이터 모두 삭제·회원 탈퇴가 함께 보인다.
 */
export function AboutScreen() {
  const { resetAll } = useStartup();

  return (
    <PageShell back={{ fallbackHref: "/saved", label: "마이페이지", wide: true }}>
      <div className="space-y-5">
        <Card id="formulas" title="계산 방법">
          <div className="space-y-2.5">
            {FORMULAS.map((formula) => (
              <FormulaBlock key={formula.title} formula={formula} />
            ))}
          </div>
        </Card>

        <Card id="privacy" title="개인정보 처리">
          <BulletList items={PRIVACY_NOTES} />
        </Card>

        <AccountSection onCleared={resetAll} />
        <DeleteMyData onCleared={resetAll} />
      </div>
    </PageShell>
  );
}
