import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ContractConsentList,
  ContractUpload,
  DiagnosisTarget,
  ExampleOffer,
} from "@/components/screens/contract-upload";
import { createContract } from "@/lib/api/contracts";
import { getDiagnosis } from "@/lib/api/diagnoses";
import { ApiError, errorKindFromStatus } from "@/lib/api/errors";
import { findMock } from "@/lib/api/mock";
import {
  CONTRACT_CONSENT_REFUSAL,
  CONTRACT_CONSENT_VERSION,
  CONTRACT_CONSENTS,
  type ContractConsent,
} from "@/lib/contract-consent";
import {
  addContractFiles,
  buildContractForm,
  canSubmitContract,
  allowDiagnosisLink,
  forgetDiagnosisLink,
  isDiagnosisLinkForgotten,
  linkableDiagnosisId,
  resetForgottenDiagnosisLinks,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  reportDiagnosisId,
  restartsContract,
  uploadFailure,
  type ContractDraft,
  type DiagnosisLinkStatus,
} from "@/lib/contract-upload";
import { SAMPLE_DIAGNOSIS_DETAIL, SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";

const file = (name: string, size = 1000, type = "image/jpeg") => ({ name, size, type });
const apiError = (status: number, code: string | null = null) =>
  new ApiError(errorKindFromStatus(status), status, code);

describe("계약서 파일 검사 (R2)", () => {
  it("JPG·PNG·PDF 를 고른 순서대로 붙인다", () => {
    const first = [file("1.jpg")];
    const next = [file("2.png", 1000, "image/png"), file("3.pdf", 1000, "application/pdf")];

    const result = addContractFiles(first, next);

    expect(result.error).toBeNull();
    expect(result.files.map((item) => item.name)).toEqual(["1.jpg", "2.png", "3.pdf"]);
  });

  it.each([
    ["지원하지 않는 형식", file("a.heic", 1000, "image/heic"), "JPG, PNG, PDF"],
    ["빈 파일", file("a.jpg", 0), "빈 파일"],
    ["10MB 초과", file("a.jpg", MAX_FILE_BYTES + 1), "10MB 이하"],
  ])("%s은 함께 고른 파일까지 붙이지 않는다", (_, bad, message) => {
    const result = addContractFiles([file("kept.jpg")], [file("ok.jpg"), bad]);

    expect(result.files.map((item) => item.name)).toEqual(["kept.jpg"]);
    expect(result.error).toContain(message);
  });

  it("파일당 10MB, 합계 20MB 까지는 받고 넘으면 거절한다", () => {
    const two = [file("a.jpg", MAX_FILE_BYTES), file("b.jpg", MAX_TOTAL_BYTES - MAX_FILE_BYTES)];
    expect(addContractFiles([], two).error).toBeNull();

    const over = addContractFiles(two, [file("c.jpg", 1)]);
    expect(over.files).toHaveLength(2);
    expect(over.error).toContain("20MB");
  });

  it("10쪽까지만 받는다", () => {
    const ten = Array.from({ length: 10 }, (_, i) => file(`${i}.jpg`));
    expect(addContractFiles([], ten).error).toBeNull();
    expect(addContractFiles(ten, [file("11.jpg")]).error).toContain("10쪽");
  });
});

describe("올리기 조건", () => {
  const ready = { consents: [true, true, true], fileCount: 1, link: "none" as DiagnosisLinkStatus, submitting: false };

  it("모두 동의하고 파일이 있어야 올린다", () => {
    expect(canSubmitContract(ready)).toBe(true);
    expect(canSubmitContract({ ...ready, link: "ready" })).toBe(true);
  });

  it.each([
    ["하나라도 동의하지 않음", { consents: [true, false, true] }],
    ["파일 없음", { fileCount: 0 }],
    ["올리는 중", { submitting: true }],
    ["진단 불러오는 중", { link: "loading" as const }],
    ["진단 없음", { link: "not_found" as const }],
    ["진단 불러오기 실패", { link: "error" as const }],
  ])("%s이면 올리지 못한다", (_, change) => {
    expect(canSubmitContract({ ...ready, ...change })).toBe(false);
  });
});

describe("A15 전송 본문", () => {
  const files = [
    new File(["a"], "1.jpg", { type: "image/jpeg" }),
    new File(["b"], "2.pdf", { type: "application/pdf" }),
  ];

  it("파일 순서와 동의 값을 담고, 진단이 없으면 diagnosis_id 를 보내지 않는다", () => {
    const form = buildContractForm(files, { consentVersion: CONTRACT_CONSENT_VERSION, diagnosisId: null });

    expect((form.getAll("files") as File[]).map((item) => item.name)).toEqual(["1.jpg", "2.pdf"]);
    expect(form.get("consent_version")).toBe("contract-draft-2026-12-06");
    expect(form.get("consented")).toBe("true");
    expect(form.has("diagnosis_id")).toBe(false);
  });

  it("진단에서 오면 diagnosis_id 를 보낸다", () => {
    const form = buildContractForm(files, { consentVersion: "v", diagnosisId: SAMPLE_DIAGNOSIS_ID });
    expect(form.get("diagnosis_id")).toBe(SAMPLE_DIAGNOSIS_ID);
  });
});

describe("올리기 실패", () => {
  it("503 만 예시 결과를 제안한다", () => {
    expect(uploadFailure(apiError(503, "service_unavailable"), { linked: false })).toEqual({ kind: "example" });
  });

  it.each([
    [apiError(413, "file_too_large"), "너무 커요"],
    [apiError(415, "unsupported_file"), "올릴 수 없는 형식"],
    [apiError(422, "too_many_pages"), "쪽수"],
    [apiError(422, "encrypted_file"), "암호"],
    [apiError(422, "consent_required"), "동의 내용"],
    [apiError(429, "rate_limited"), "요청이 많아요"],
    [apiError(429), "요청이 많아요"],
    [apiError(404, "not_found"), "찾을 수 없어요"],
    [apiError(500), "잠시 후"],
    [new ApiError("network", null), "인터넷 연결"],
  ])("그 밖의 오류는 사유만 알린다: %s", (error, title) => {
    const failure = uploadFailure(error, { linked: false });

    expect(failure.kind).toBe("message");
    expect(failure.kind === "message" && failure.title).toContain(title);
  });

  it("409 contract_processing 은 분석 중인 계약을 찾아 안내한다", () => {
    expect(uploadFailure(apiError(409, "contract_processing"), { linked: false })).toEqual({ kind: "processing" });
    expect(uploadFailure(apiError(409, "contract_processing"), { linked: true })).toEqual({ kind: "processing" });
  });

  it("진단을 연결해 올렸는데 404 면 진단이 없는 것으로 본다", () => {
    expect(uploadFailure(apiError(404, "not_found"), { linked: true })).toEqual({ kind: "diagnosis_not_found" });
  });
});

describe("API 호출", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("A15 는 multipart 로 보내고 JSON Content-Type 을 붙이지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ detail: "준비 중", code: "service_unavailable" }), { status: 503 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const form = new FormData();

    const error = await createContract(form).catch((reason: unknown) => reason);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/v1\/contracts$/);
    expect(init.method).toBe("POST");
    expect(init.body).toBe(form);
    expect(init.headers).not.toHaveProperty("Content-Type");
    expect(uploadFailure(error, { linked: false })).toEqual({ kind: "example" });
  });

  it("A15 예시 응답은 로그인하면 503, 아니면 401 이다", () => {
    const handler = findMock("POST", "/api/v1/contracts");
    const call = (authenticated: boolean) => () =>
      handler?.({ method: "POST", path: "/api/v1/contracts", query: new URLSearchParams(), body: null, authenticated });

    expect(call(true)).toThrow(expect.objectContaining({ status: 503 }));
    expect(call(false)).toThrow(expect.objectContaining({ status: 401 }));
  });

  it("A11 은 진단 ID 로 부른다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(SAMPLE_DIAGNOSIS_DETAIL)));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getDiagnosis(SAMPLE_DIAGNOSIS_ID)).resolves.toEqual(SAMPLE_DIAGNOSIS_DETAIL);
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(new RegExp(`/api/v1/diagnoses/${SAMPLE_DIAGNOSIS_ID}$`));
  });

  it("A11 예시 응답은 예시 진단만 돌려주고 나머지는 404 다", () => {
    const call = (id: string) => () => {
      const path = `/api/v1/diagnoses/${id}`;
      return findMock(
        "GET",
        path,
      )?.({
        method: "GET",
        path,
        query: new URLSearchParams(),
        body: undefined,
        authenticated: true,
      });
    };

    expect(call(SAMPLE_DIAGNOSIS_ID)()).toEqual(SAMPLE_DIAGNOSIS_DETAIL);
    expect(call("other")).toThrow(expect.objectContaining({ status: 404 }));
  });
});

describe("동의 문구 (R1, SCRUM-201)", () => {
  const text = JSON.stringify(CONTRACT_CONSENTS);

  it.each(["가리기 전", "한국 지역", "24시간", "삭제", "한국 밖", "가린 글만", "30일", "연결만 풀려요", "확인 중"])(
    "'%s' 를 알린다",
    (phrase) => expect(text).toContain(phrase),
  );

  const consent = (id: ContractConsent["id"]) => {
    const found = CONTRACT_CONSENTS.find((item) => item.id === id)!;
    return {
      all: JSON.stringify(found),
      detail: (label: string) => found.details.find((item) => item.label === label)?.text ?? "",
    };
  };

  it.each<ContractConsent["id"]>(["original", "analysis", "retention"])("%s 항목은 처리 목적을 알린다", (id) => {
    expect(consent(id).detail("목적")).not.toBe("");
  });

  it("원본·글자 인식 보관분(24시간)과 검토 결과(30일)의 기간을 섞지 않는다", () => {
    expect(consent("original").detail("글자 인식 보관분")).toContain("분석이 끝난 때부터 24시간");
    expect(consent("original").all).not.toContain("30일");
    expect(consent("retention").detail("보관 기간")).toContain("30일");
    expect(consent("retention").all).not.toContain("24시간");
  });

  it("원본이 바로 지워지지 않는 예외를 알리고 삭제 시한을 약속하지 않는다", () => {
    const original = consent("original").detail("원본 삭제");

    expect(original).toContain("바로 지워지지 않을 수 있어요");
    expect(original).toContain("보장되지 않아요");
    expect(text).not.toContain("24시간 안에");
    expect(consent("original").detail("글자 인식 보관분")).toContain("확인 중");
  });

  it("법령 검색에 보내는 글과 처리 위치를 알리고 보관 조건은 확인 중으로 적는다", () => {
    const search = consent("analysis").detail("법령 검색");

    expect(search).toContain("가린 계약서 글");
    expect(search).toContain("한국 지역");
    expect(search).toContain("검색은 미국 서부");
    expect(consent("analysis").detail("AI 서비스의 보관")).toMatch(/법령 검색.*확인 중/);
  });

  it("국외 처리는 글을 숫자로 바꾸는 단계(한국 지역)와 검색(미국 서부)을 구분한다", () => {
    const overseas = consent("analysis").detail("국외 처리");

    expect(overseas).toContain("숫자로 바꾸는 단계는 한국 지역");
    expect(overseas).toContain("검색은 미국 서부");
    expect(overseas).not.toContain("법령 검색에 보내는 가린 글은 미국에서");
  });

  it("학습 사용은 법령 검색 서비스만 근거가 있고 글자 인식·개인정보 찾기는 확인 중으로 둔다", () => {
    const training = consent("analysis").detail("학습 사용");

    expect(training).toContain("법령 검색 서비스도 고객 데이터를 모델 학습에 쓰지 않는다");
    expect(training).toMatch(/글자 인식·개인정보 찾기 서비스의 학습 사용 여부는 확인 중/);
    expect(training).not.toMatch(/법령 검색 서비스의 학습 사용 여부는 확인 중/);
  });

  it("서비스 서버와 검토 결과의 보관 위치를 알린다", () => {
    expect(consent("original").detail("처리하는 곳")).toContain("서비스 서버(미국 서부)");
    expect(consent("analysis").detail("국외 처리")).toContain("가리기 전");
    expect(consent("retention").detail("보관하는 곳")).toContain("캐나다");
  });

  it("거부할 수 있고 거부하면 무엇을 못 하는지 알린다", () => {
    expect(CONTRACT_CONSENT_REFUSAL).toContain("동의하지 않을 수 있어요");
    expect(CONTRACT_CONSENT_REFUSAL).toContain("올려 검토할 수 없어요");
  });

  it("초안임과 버전을 화면에 표시한다", () => {
    const markup = renderToStaticMarkup(
      createElement(ContractConsentList, { checked: [false, false, false], onChange: vi.fn() }),
    );
    expect(markup).toContain("초안 · 법률 검토 전");
    expect(markup).toContain(CONTRACT_CONSENT_VERSION);
    expect(markup.match(/type="checkbox"/g)).toHaveLength(3);
  });
});

describe("S06 화면", () => {
  it("로그아웃 상태(정적 HTML)에서는 파일 선택·올리기를 막고 예시 계약서만 열 수 있다 (SCRUM-325)", () => {
    const markup = renderToStaticMarkup(createElement(ContractUpload, { diagnosisId: null, onShowExample: vi.fn() }));
    const inputs = markup.match(/<input[^>]*type="file"[^>]*>/g) ?? [];

    // 브라우저(웹)에서는 카메라 찍기 버튼 없이 파일 고르기만 둔다. 찍기·스캔은 앱에서만.
    // 파일이 없으면 위쪽 `파일 고르기`는 숨기고 하단 고정 버튼(계약서 고르기)이 여는 숨은 입력만 남는다 (SCRUM-381)
    expect(inputs).toHaveLength(1);
    expect(markup).not.toContain("계약서 추가하기");
    expect(inputs.filter((input) => input.includes('capture="environment"'))).toHaveLength(0);
    expect(markup).not.toContain("카메라로 찍기");
    // 파일이 없을 때 하단 버튼은 계약서 고르기(앱은 스캔하기)다. 누르면 로그인 창을 띄운다
    expect(markup).toMatch(/<button[^>]*>.*계약서 고르기.*\(사진, PDF\)<\/span><\/span><\/button>/);
    expect(markup).toContain("로그인하면 내 계약서를 올려 검토할 수 있어요");
    expect(markup).not.toMatch(/<button[^>]*disabled=""[^>]*>계약서가 없어요/);
    expect(markup).toContain("파일당 10MB · 합계 20MB · 최대 10쪽");
    expect(markup).not.toContain("예시 결과 보기");
  });

  it("분석을 쓸 수 없으면 예시 데이터임을 알리고 버튼으로만 넘어간다", () => {
    const onShowExample = vi.fn();
    const markup = renderToStaticMarkup(createElement(ExampleOffer, { onShowExample }));

    expect(markup).toContain("예시 데이터");
    expect(markup).toContain("올린 파일은 분석되지 않았어요");
    expect(markup).toContain("예시 결과 보기");
    expect(onShowExample).not.toHaveBeenCalled();
  });

  const target = (status: DiagnosisLinkStatus) =>
    renderToStaticMarkup(
      createElement(DiagnosisTarget, {
        status,
        diagnosis: status === "ready" ? SAMPLE_DIAGNOSIS_DETAIL : null,
        onRetry: vi.fn(),
        onUnlink: vi.fn(),
      }),
    );

  it("연결할 진단의 주소·업종·입력 월세를 보여 준다", () => {
    const markup = target("ready");

    expect(markup).toContain(SAMPLE_DIAGNOSIS_DETAIL.address);
    expect(markup).toContain("카페");
    expect(markup).toContain("250만");
    expect(markup).toContain("별도");
  });

  it("연결한 진단 오른쪽 위에 연결 끊기(X)를 둔다", () => {
    expect(target("ready")).toContain('aria-label="진단 연결 끊기"');
    expect(target("loading")).not.toContain("진단 연결 끊기");
  });

  it("끊은 진단은 이 탭에서 다시 잇지 않고, 다른 진단은 그대로 잇는다", () => {
    resetForgottenDiagnosisLinks();
    forgetDiagnosisLink("diag_old");
    expect(isDiagnosisLinkForgotten("diag_old")).toBe(true);
    expect(isDiagnosisLinkForgotten("diag_new")).toBe(false);
    resetForgottenDiagnosisLinks();
    expect(isDiagnosisLinkForgotten("diag_old")).toBe(false);
  });

  it("진단 결과에서 계약서 검토로 다시 넘어오면 끊었던 진단도 다시 잇는다", () => {
    resetForgottenDiagnosisLinks();
    forgetDiagnosisLink("diag_1");
    allowDiagnosisLink("diag_1");
    expect(isDiagnosisLinkForgotten("diag_1")).toBe(false);
  });

  it("진단이 없으면 연결 없이 올리기를, 불러오지 못하면 다시 시도도 제공한다", () => {
    expect(target("none")).toBe("");
    expect(target("not_found")).toContain("연결 없이 올리기");
    expect(target("not_found")).not.toContain("다시 불러오기");
    expect(target("error")).toContain("다시 불러오기");
  });
});

describe("계약 화면과 진단 결과 사이에서 연결한 진단 (SCRUM-223)", () => {
  const draft = (diagnosisId: string | null): ContractDraft => ({ files: [], diagnosisId, contractId: null });

  it.each<DiagnosisLinkStatus>(["loading", "ready", "error"])("%s 상태면 그 진단을 연결 대상으로 본다", (status) => {
    expect(linkableDiagnosisId("diag_1", status)).toBe("diag_1");
  });

  it("진단을 찾을 수 없거나 연결을 해제했으면 연결 대상이 없다", () => {
    expect(linkableDiagnosisId("diag_1", "not_found")).toBeNull();
    expect(linkableDiagnosisId(null, "none")).toBeNull();
  });

  it("올리기 단계의 진단 결과는 지금 연결하려는 진단이다", () => {
    expect(reportDiagnosisId("upload", "diag_2", draft("diag_1"))).toBe("diag_2");
    expect(reportDiagnosisId("upload", null, draft("diag_1"))).toBeNull();
  });

  it.each(["review", "result"] as const)("%s 단계의 진단 결과는 올릴 때 연결한 진단이다", (stage) => {
    expect(reportDiagnosisId(stage, "diag_2", draft("diag_1"))).toBe("diag_1");
    expect(reportDiagnosisId(stage, "diag_2", draft(null))).toBeNull();
    expect(reportDiagnosisId(stage, "diag_2", null)).toBeNull();
  });

  it("같은 진단의 계약을 보던 중이면 그 단계를 둔다", () => {
    expect(restartsContract("diag_1", draft("diag_1"))).toBe(false);
  });

  it.each([
    ["다른 진단의 계약", draft("diag_2")],
    ["연결 없는 계약", draft(null)],
    ["보던 계약 없음", null],
  ])("%s: 올리기부터 시작한다", (_name, current) => {
    expect(restartsContract("diag_1", current)).toBe(true);
  });
});
