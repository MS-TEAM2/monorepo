import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiagnosisOptions, LinkConfirm, NoDiagnosis } from "@/components/screens/contract-diagnosis-picker";
import { ContractResultContent } from "@/components/screens/contract-server-result";
import { linkContractDiagnosis, type ContractApplication, type ContractDetail } from "@/lib/api/contracts";
import type { DiagnosisDetail, DiagnosisList } from "@/lib/api/diagnoses";
import { ApiError, errorKindFromStatus } from "@/lib/api/errors";
import { findMock, type HttpMethod } from "@/lib/api/mock";
import { confirmedTermRows } from "@/lib/contract-apply";
import { linkFailure } from "@/lib/contract-failure";
import {
  appendDiagnoses,
  buildLinkRequest,
  isOtherCategory,
  loadRents,
  rentLabel,
  usesSampleCostsForLiveDiagnosis,
  type DiagnosisRent,
} from "@/lib/contract-link";
import { IDLE_POLL } from "@/lib/contract-progress";
import { buildTermsRequest } from "@/lib/contract-terms";
import { resetSampleContracts, SAMPLE_CONTRACT_ID, SAMPLE_UNLINKED_CONTRACT_ID } from "@/lib/mock/contracts";
import {
  SAMPLE_DIAGNOSIS_DETAIL,
  SAMPLE_DIAGNOSIS_ID,
  SAMPLE_DIAGNOSIS_LIST_ITEM,
  SAMPLE_OTHER_DIAGNOSIS_ID,
} from "@/lib/mock/diagnoses";
import { createContractFields } from "@/lib/mock/startup/data";

const apiError = (status: number, code: string | null = null) =>
  new ApiError(errorKindFromStatus(status), status, code);

/** 예시 응답을 로그인한 사용자로 부른다 */
function mock<T>(method: HttpMethod, path: string, body?: unknown, query = ""): T {
  const handler = findMock(method, path);
  if (!handler) throw new Error(`${method} ${path} 예시가 없다`);
  return handler({ method, path, query: new URLSearchParams(query), body, authenticated: true }) as T;
}

const contractPath = (id: string) => `/api/v1/contracts/${id}`;
const link = (id: string, body: unknown) => mock<ContractDetail>("PATCH", `${contractPath(id)}/diagnosis`, body);
const linkTo = (id: string, diagnosisId: string) => link(id, { diagnosis_id: diagnosisId, same_place_confirmed: true });
const read = (id: string) => mock<ContractDetail>("GET", contractPath(id));
const apply = (id: string) =>
  mock<ContractApplication>("POST", `${contractPath(id)}/apply`, {
    exit: { month: 12, obligation_months: 6 },
  });

/** 월세와 계약 기간만 확인한 예시 계약 */
function confirm(id: string): ContractDetail {
  const fields = createContractFields().map((field) =>
    ["rent", "start", "end"].includes(field.key) ? { ...field, ok: true } : field,
  );
  return mock<ContractDetail>("PATCH", `${contractPath(id)}/terms`, buildTermsRequest(fields).body);
}

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("오류가 나지 않았다");
}

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element);

beforeEach(resetSampleContracts);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("진단 연결 본문", () => {
  it("같은 자리 확인 없이는 만들지 않는다", () => {
    expect(buildLinkRequest("d1", null, false)).toBeNull();
  });

  it("고르지 않았거나 지금 연결한 진단이면 만들지 않는다", () => {
    expect(buildLinkRequest(null, null, true)).toBeNull();
    expect(buildLinkRequest("d1", "d1", true)).toBeNull();
  });

  it("확인하면 same_place_confirmed 와 함께 보낸다", () => {
    expect(buildLinkRequest("d2", "d1", true)).toEqual({ diagnosis_id: "d2", same_place_confirmed: true });
  });

  it("처음 연결할 때는 다른 업종으로 보지 않는다", () => {
    expect(isOtherCategory(null, "korean")).toBe(false);
    expect(isOtherCategory("cafe", "cafe")).toBe(false);
    expect(isOtherCategory("cafe", "korean")).toBe(true);
  });

  it("실제 모드에서는 PATCH 로 보낸다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const fetchMock = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await linkContractDiagnosis(SAMPLE_CONTRACT_ID, { diagnosis_id: null });

    const [[url, init]] = fetchMock.mock.calls as [string, RequestInit][];
    expect(url).toMatch(new RegExp(`/api/v1/contracts/${SAMPLE_CONTRACT_ID}/diagnosis$`));
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ diagnosis_id: null });
  });
});

describe("진단 목록의 입력 월세 (A11 로 보강)", () => {
  const detail = (rent: number) => ({
    ...SAMPLE_DIAGNOSIS_DETAIL,
    costs: { ...SAMPLE_DIAGNOSIS_DETAIL.costs, monthly_rent: rent },
  });

  async function run(ids: string[], load: (id: string) => Promise<DiagnosisDetail>, signal?: AbortSignal) {
    const rents = new Map<string, DiagnosisRent | null>();
    await loadRents(ids, { load, signal, onRent: (id, rent) => rents.set(id, rent) });
    return rents;
  }

  it("동시에 두 건까지만 부른다", async () => {
    let active = 0;
    let most = 0;
    const rents = await run(["a", "b", "c", "d", "e"], async () => {
      most = Math.max(most, ++active);
      await Promise.resolve();
      active--;
      return detail(2_500_000);
    });

    expect(most).toBe(2);
    expect(rents.size).toBe(5);
  });

  it("실패한 항목은 월세만 비우고 나머지는 채운다", async () => {
    const rents = await run(["a", "gone", "c"], async (id) => {
      if (id === "gone") throw apiError(404);
      return detail(3_000_000);
    });

    expect(rents.get("gone")).toBeNull();
    expect(rents.get("a")).toEqual({ monthlyRentKrw: 3_000_000, vatIncluded: false });
    expect(rents.get("c")).toEqual({ monthlyRentKrw: 3_000_000, vatIncluded: false });
  });

  it("요청이 많으면(429) 남은 항목은 부르지 않고 비운다", async () => {
    const load = vi.fn(async (): Promise<DiagnosisDetail> => {
      throw apiError(429);
    });
    const rents = await run(["a", "b", "c", "d", "e"], load);

    expect(load).toHaveBeenCalledTimes(2);
    expect([...rents.values()]).toEqual([null, null, null, null, null]);
  });

  it("화면이 닫히면 더 부르지 않고 알리지 않는다", async () => {
    const controller = new AbortController();
    const load = vi.fn(async () => {
      controller.abort();
      return detail(1);
    });
    const rents = await run(["a", "b", "c", "d", "e"], load, controller.signal);

    expect(load).toHaveBeenCalledTimes(1);
    expect(rents.size).toBe(0);
  });

  it("월세와 부가세 여부를 쓴다", () => {
    expect(rentLabel({ monthlyRentKrw: 2_500_000, vatIncluded: false })).toBe("입력 월세 250만원 (부가세 별도)");
  });

  it("다음 쪽의 겹친 진단은 한 번만 둔다", () => {
    const next = { ...SAMPLE_DIAGNOSIS_LIST_ITEM, id: "next" };

    expect(appendDiagnoses([SAMPLE_DIAGNOSIS_LIST_ITEM], [SAMPLE_DIAGNOSIS_LIST_ITEM, next])).toEqual([
      SAMPLE_DIAGNOSIS_LIST_ITEM,
      next,
    ]);
  });
});

describe("진단 고르기 화면", () => {
  const items = () => mock<DiagnosisList>("GET", "/api/v1/diagnoses").items;
  const options = (currentId: string | null, rents: Record<string, DiagnosisRent | null> = {}) =>
    render(
      createElement(DiagnosisOptions, {
        items: items(),
        rents,
        currentId,
        currentCategoryId: currentId ? "cafe" : null,
        selectedId: null,
        onSelect: vi.fn(),
      }),
    );
  const confirmArea = (currentId: string | null, confirmed: boolean) =>
    render(
      createElement(LinkConfirm, {
        currentId,
        currentCategoryId: currentId ? "cafe" : null,
        selected: items().find((item) => item.id === SAMPLE_OTHER_DIAGNOSIS_ID) ?? null,
        confirmed,
        submitting: false,
        failure: null,
        onConfirmedChange: vi.fn(),
        onSubmit: vi.fn(),
      }),
    );
  const submitButton = (html: string) => html.match(/<button type="button"(?![^>]*role="checkbox")[^>]*>/)?.[0] ?? "";

  it("주소·업종·진단일·입력 월세를 보여 준다", () => {
    const html = options(null, { [SAMPLE_DIAGNOSIS_ID]: { monthlyRentKrw: 2_500_000, vatIncluded: false } });

    for (const text of ["서울 마포구 양화로 160", "카페", "진단일 2026-11-25", "입력 월세 250만원 (부가세 별도)"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("입력 월세를 확인하는 중이에요");
  });

  it("월세를 불러오지 못해도 항목은 남고 월세만 빠진다", () => {
    const html = options(null, { [SAMPLE_DIAGNOSIS_ID]: null, [SAMPLE_OTHER_DIAGNOSIS_ID]: null });

    expect(html).toContain("서울 마포구 양화로 160");
    expect(html).toContain("서울 성동구 아차산로 100");
    expect(html).not.toContain("입력 월세");
  });

  it("처음 연결할 때는 다른 업종을 표시하지 않는다", () => {
    expect(options(null)).not.toContain("다른 업종 진단");
    expect(confirmArea(null, true)).not.toContain("다른 업종 진단");
  });

  it("바꿀 때는 업종이 다른 진단과 지금 연결한 진단을 표시한다", () => {
    const html = options(SAMPLE_DIAGNOSIS_ID);

    expect(html).toContain("지금 연결한 진단");
    expect(html.match(/다른 업종 진단/g)).toHaveLength(1);
    expect(confirmArea(SAMPLE_DIAGNOSIS_ID, false)).toContain("다른 업종 진단이에요");
  });

  it("같은 자리 확인 전에는 연결 버튼을 누를 수 없다", () => {
    expect(submitButton(confirmArea(null, false))).toContain('disabled=""');
    expect(submitButton(confirmArea(null, true))).not.toContain('disabled=""');
    expect(confirmArea(null, true)).toContain("같은 자리의 계약서입니다");
  });

  it("진단이 없으면 진단 먼저 하기를 안내한다", () => {
    const html = render(createElement(NoDiagnosis, { onStartDiagnosis: vi.fn() }));

    expect(html).toContain("진단 먼저 하기");
    expect(html).toContain("자동으로 연결하지 않아요");
  });
});

describe("A33 예시 응답", () => {
  it("같은 자리 확인이 없으면 422 다", () => {
    expect(thrown(() => link(SAMPLE_UNLINKED_CONTRACT_ID, { diagnosis_id: SAMPLE_DIAGNOSIS_ID }))).toMatchObject({
      status: 422,
      code: "same_place_unconfirmed",
    });
    expect(read(SAMPLE_UNLINKED_CONTRACT_ID).diagnosis_id).toBeNull();
  });

  it("모르는 진단은 404 다", () => {
    expect(thrown(() => linkTo(SAMPLE_CONTRACT_ID, "unknown"))).toMatchObject({ status: 404 });
  });

  it("연결하면 확인한 조건을 그 진단에 반영할 수 있다", () => {
    confirm(SAMPLE_UNLINKED_CONTRACT_ID);

    expect(linkTo(SAMPLE_UNLINKED_CONTRACT_ID, SAMPLE_DIAGNOSIS_ID).diagnosis_id).toBe(SAMPLE_DIAGNOSIS_ID);
    expect(apply(SAMPLE_UNLINKED_CONTRACT_ID).before.break_even_sales).toBeGreaterThan(0);
  });

  it("바꾸면 이전 계산을 지우고 바꾼 진단의 비용으로 다시 계산한다", () => {
    confirm(SAMPLE_CONTRACT_ID);
    const before = apply(SAMPLE_CONTRACT_ID);

    expect(linkTo(SAMPLE_CONTRACT_ID, SAMPLE_OTHER_DIAGNOSIS_ID).application).toBeNull();
    expect(read(SAMPLE_CONTRACT_ID).application).toBeNull();
    expect(apply(SAMPLE_CONTRACT_ID).before.break_even_sales).not.toBe(before.before.break_even_sales);
  });

  it("지금과 같은 진단을 보내면 이전 계산을 남긴다", () => {
    confirm(SAMPLE_CONTRACT_ID);
    apply(SAMPLE_CONTRACT_ID);

    expect(linkTo(SAMPLE_CONTRACT_ID, SAMPLE_DIAGNOSIS_ID).application).not.toBeNull();
  });

  it("해제하면 계산을 지우고 반영은 409 다", () => {
    confirm(SAMPLE_CONTRACT_ID);
    apply(SAMPLE_CONTRACT_ID);

    expect(link(SAMPLE_CONTRACT_ID, { diagnosis_id: null })).toMatchObject({ diagnosis_id: null, application: null });
    expect(thrown(() => apply(SAMPLE_CONTRACT_ID))).toMatchObject({ code: "contract_not_linked" });
  });

  it("진단이 실제 서버면 모르는 ID 도 받고 예시 비용임을 알린다", () => {
    vi.stubEnv("NEXT_PUBLIC_DIAGNOSIS_MODE", "live");
    confirm(SAMPLE_UNLINKED_CONTRACT_ID);

    expect(usesSampleCostsForLiveDiagnosis()).toBe(true);
    expect(linkTo(SAMPLE_UNLINKED_CONTRACT_ID, "server-diagnosis").diagnosis_id).toBe("server-diagnosis");
    expect(apply(SAMPLE_UNLINKED_CONTRACT_ID).simulation_id).toBeTruthy();
  });

  it("A10 은 커서로 나눠 준다", () => {
    const first = mock<DiagnosisList>("GET", "/api/v1/diagnoses", undefined, "limit=1");
    const second = mock<DiagnosisList>("GET", "/api/v1/diagnoses", undefined, `limit=1&cursor=${first.next_cursor}`);

    expect(first.items.map((item) => item.id)).toEqual([SAMPLE_DIAGNOSIS_ID]);
    expect(second.items.map((item) => item.id)).toEqual([SAMPLE_OTHER_DIAGNOSIS_ID]);
    expect(second.next_cursor).toBeNull();
  });
});

describe("A33 실패 처리", () => {
  it("연결하다 받은 404 는 계약을 확인하고, 해제하다 받은 404 는 계약 없음이다", () => {
    expect(linkFailure(apiError(404), true)).toEqual({ kind: "check_contract" });
    expect(linkFailure(apiError(404), false)).toEqual({ kind: "not_found" });
  });

  it.each(["contract_processing", "contract_failed"])("%s 는 계약을 다시 조회한다", (code) => {
    expect(linkFailure(apiError(409, code), true)).toEqual({ kind: "reload" });
  });

  it.each([
    [apiError(422, "same_place_unconfirmed"), "같은 자리인지 확인해 주세요"],
    [apiError(503), "지금은 진단 연결을 바꿀 수 없어요"],
    [apiError(429), "요청이 많아요"],
  ])("그 밖의 실패(%#)는 연결을 두고 알린다", (error, title) => {
    expect(linkFailure(error, true)).toMatchObject({ kind: "message", title });
  });
});

describe("S08 연결 상태별 화면", () => {
  const content = (detail: ContractDetail) =>
    render(
      createElement(ContractResultContent, {
        detail,
        poll: IDLE_POLL,
        onCheck: vi.fn(),
        onReload: vi.fn(),
        onReupload: vi.fn(),
        onUploadNew: vi.fn(),
        onStartDiagnosis: vi.fn(),
        onDeleteBusyChange: vi.fn(),
        onDeleted: vi.fn(),
      }),
    );

  it("연결 전에는 비교하기·확인한 조건·특약만 보여 준다", () => {
    const html = content(confirm(SAMPLE_UNLINKED_CONTRACT_ID));

    for (const text of ["내 진단과 연결하고 비교 보기", "확인한 조건", "월세", "특약 검토 결과"]) {
      expect(html).toContain(text);
    }
    for (const hidden of ["손익 전후 변화", "전후 비교 보기", "진단 바꾸기", "연결 해제"]) {
      expect(html).not.toContain(hidden);
    }
  });

  it("연결한 계약에는 바꾸기와 해제를 둔다", () => {
    const html = content(confirm(SAMPLE_CONTRACT_ID));

    expect(html).toContain("진단 바꾸기");
    expect(html).toContain("연결 해제");
    expect(html).not.toContain("내 진단과 연결하고 비교 보기");
  });

  it("계약은 예시이고 진단은 실제 서버면 비교 숫자가 예시 비용임을 알린다", () => {
    const detail = confirm(SAMPLE_CONTRACT_ID);

    expect(content(detail)).not.toContain("비교 숫자는 예시 비용이에요");
    vi.stubEnv("NEXT_PUBLIC_DIAGNOSIS_MODE", "live");
    expect(content(detail)).toContain("비교 숫자는 예시 비용이에요");
  });

  it("진단이 실제 서버면 비교 바로 위에서도 예시 비용임을 알린다", () => {
    confirm(SAMPLE_CONTRACT_ID);
    apply(SAMPLE_CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_DIAGNOSIS_MODE", "live");
    const html = content(read(SAMPLE_CONTRACT_ID));

    const notice = html.indexOf("연결한 진단의 값이 아니라 예시 비용이에요");
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(html.indexOf("손익 전후 변화"));
  });

  it("확인한 조건만 보여 준다", () => {
    expect(confirmedTermRows(confirm(SAMPLE_UNLINKED_CONTRACT_ID).terms).map((row) => row.key)).toEqual([
      "monthly_rent",
      "start_date",
      "end_date",
    ]);
  });
});
