import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ContractClauseButton } from "@/components/screens/contract-clause-list";
import { ApiError } from "@/lib/api/errors";
import {
  canAddClause,
  clauseFailure,
  clausePage,
  clauseSummary,
  clauseText,
  MAX_CLAUSE_LENGTH,
  MAX_USER_CLAUSES,
} from "@/lib/contract-clauses";
import type { ContractJudgments, Judgment } from "@/lib/contract-judgments";

const item = (patch: Partial<Judgment> = {}): Judgment => ({
  id: "j1",
  page_no: 1,
  evidence_text: "시험 원문",
  verdict: "ok",
  phrase: null,
  rule_id: null,
  severity: null,
  reason: "",
  check_points: [],
  question: "",
  laws: [],
  source: "ocr",
  ...patch,
});
const judgments = (items: Judgment[]): ContractJudgments => ({ status: "ok", items });
const user = (id: string, patch: Partial<Judgment> = {}) =>
  item({ id, source: "user", verdict: "check", page_no: 0, reason: "직접 추가한 특약이에요.", ...patch });

describe("clauseSummary", () => {
  it("전체와 판정별 건수, 직접 추가한 건수를 센다", () => {
    const summary = clauseSummary(
      judgments([
        item({ id: "a", verdict: "caution" }),
        item({ id: "b", verdict: "check" }),
        item({ id: "c" }),
        item({ id: "d" }),
        user("u"),
      ]),
    );

    expect(summary).toEqual({ total: 5, caution: 1, check: 2, ok: 2, user: 1 });
  });

  it("직접 추가한 특약이 한도에 닿으면 더 추가할 수 없다", () => {
    const some = judgments(Array.from({ length: MAX_USER_CLAUSES - 1 }, (_, i) => user(`u${i}`)));
    const full = judgments([...some.items, user("last")]);

    expect(canAddClause(some)).toBe(true);
    expect(canAddClause(full)).toBe(false);
  });
});

describe("clauseText", () => {
  it("앞뒤 공백을 지운다", () => {
    expect(clauseText("  원상복구는 임차인이 한다 \n")).toBe("원상복구는 임차인이 한다");
  });

  it.each(["", "   ", "가".repeat(MAX_CLAUSE_LENGTH + 1)])("비었거나 너무 길면 null (%#)", (raw) => {
    expect(clauseText(raw)).toBeNull();
  });

  it("500자까지는 받는다", () => {
    expect(clauseText("가".repeat(MAX_CLAUSE_LENGTH))).toHaveLength(MAX_CLAUSE_LENGTH);
  });
});

describe("clausePage", () => {
  it("읽어 낸 특약은 쪽을 보여 주고, 직접 추가한 특약은 쪽을 적었을 때만 보여 준다", () => {
    expect(clausePage(item({ page_no: 2 }))).toBe("계약서 2쪽");
    expect(clausePage(user("u"))).toBe("");
    expect(clausePage(user("u", { page_no: 3 }))).toBe("3쪽");
  });
});

describe("clauseFailure", () => {
  const conflict = (code: string) => new ApiError("conflict", 409, code);

  it("서버 코드마다 알맞은 문구를 준다", () => {
    expect(clauseFailure(conflict("clause_limit")).title).toContain(`${MAX_USER_CLAUSES}개`);
    expect(clauseFailure(conflict("contract_processing")).title).toBe("아직 분석 중이에요");
    expect(clauseFailure(conflict("judgments_unavailable")).title).toBe("특약 목록이 없는 계약이에요");
    expect(clauseFailure(new ApiError("not_found", 404, "not_found")).title).toBe("특약을 찾을 수 없어요");
  });

  it("그 밖의 오류는 공통 문구를 준다", () => {
    expect(clauseFailure(new TypeError("fetch failed")).title).toBe("인터넷 연결을 확인해 주세요");
  });
});

describe("ContractClauseButton", () => {
  it("읽어 낸 특약 전체 건수를 버튼에 보여 준다", () => {
    const html = renderToStaticMarkup(
      <ContractClauseButton
        contractId="c1"
        judgments={judgments([item({ id: "a" }), item({ id: "b", verdict: "caution" }), user("u")])}
        onChange={() => undefined}
      />,
    );

    expect(html).toContain("읽어 낸 특약 3개 모두 보기");
  });
});
