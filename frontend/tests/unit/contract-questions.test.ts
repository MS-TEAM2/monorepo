import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContractFindings } from "@/components/screens/contract-findings";
import { findingCards } from "@/lib/contract-findings";
import {
  APP_SHARE_TIMEOUT_MS,
  brokerQuestions,
  copyQuestions,
  currentShareDeps,
  questionNotice,
  shareQuestions,
  type QuestionOutcome,
  type ShareDeps,
} from "@/lib/contract-questions";
import { sampleContractDetail } from "@/lib/mock/contracts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** 실제 특약이 아닌 시험용 값 */
const card = (title: string, question: string) => ({ title, question });

describe("중개사 확인 질문 글", () => {
  it("머리글 아래에 특약 이름과 질문을 화면 순서로 번호를 매긴다", () => {
    expect(brokerQuestions([card("특약 가", "질문 가"), card("특약 나", "질문 나")])).toEqual({
      text: "[계약 전 중개사 확인 질문]\n1. (특약 가) 질문 가\n2. (특약 나) 질문 나",
      count: 2,
    });
  });

  it("같은 질문은 한 번만 넣고 개수도 한 번으로 센다", () => {
    const result = brokerQuestions([
      card("특약 가", "질문 가"),
      card("특약 가", "질문 가"),
      card("특약 나", "질문 나"),
    ]);

    expect(result.count).toBe(2);
    expect(result.text.match(/질문 가/g)).toHaveLength(1);
    expect(result.text).toContain("2. (특약 나) 질문 나");
  });

  it("예시 응답과 대상은 머리글에 표시한다", () => {
    const { text } = brokerQuestions([card("특약 가", "질문 가")], { sample: true, target: ["시험 주소", "카페"] });

    expect(text.split("\n")[0]).toBe("[예시 데이터 · 계약 전 중개사 확인 질문 · 시험 주소 · 카페]");
  });

  it("올린 계약서의 계약 원문·이유·계약 ID 는 넣지 않는다", () => {
    const detail = sampleContractDetail();
    const { text, count } = brokerQuestions(findingCards(detail.findings));

    expect(count).toBe(detail.findings.length);
    for (const finding of detail.findings) {
      expect(text).toContain(finding.question);
      expect(text).not.toContain(finding.evidence_text);
      expect(text).not.toContain(finding.reason);
    }
    expect(text).not.toContain(detail.id);
  });
});

const abort = () => Promise.reject(Object.assign(new Error("취소"), { name: "AbortError" }));
const fail = () => Promise.reject(new Error("실패"));

function deps(patch: Partial<ShareDeps> = {}) {
  const writeText = vi.fn(async (_text: string) => {});
  return { writeText, value: { appShare: null, webShare: null, clipboard: { writeText }, ...patch } };
}

describe("질문 복사", () => {
  it("클립보드에 복사한다", async () => {
    const { writeText, value } = deps();

    await expect(copyQuestions("글", value.clipboard)).resolves.toEqual({ kind: "copied", problem: null });
    expect(writeText).toHaveBeenCalledWith("글");
  });

  it.each([
    ["클립보드가 없으면", undefined],
    ["복사가 거부되면", { writeText: fail }],
  ])("%s 직접 복사로 넘긴다", async (_name, clipboard) => {
    await expect(copyQuestions("글", clipboard)).resolves.toEqual({ kind: "manual", problem: null });
  });
});

describe("질문 공유", () => {
  it("앱에서는 앱 공유만 부른다", async () => {
    const appShare = vi.fn(async () => ({ shared: true }));
    const webShare = vi.fn(async () => {});
    const { writeText, value } = deps({ appShare, webShare });

    await expect(shareQuestions("글", value)).resolves.toEqual({ kind: "shared" });
    expect(appShare).toHaveBeenCalledWith({ title: "계약 전 중개사 확인 질문", message: "글" });
    expect(webShare).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("앱에서 취소하면 복사하지 않는다", async () => {
    const { writeText, value } = deps({ appShare: async () => ({ shared: false }) });

    await expect(shareQuestions("글", value)).resolves.toEqual({ kind: "cancelled" });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("앱 공유가 실패하면 웹 공유를 거치지 않고 복사한다", async () => {
    const webShare = vi.fn(async () => {});
    const { writeText, value } = deps({ appShare: fail, webShare });

    await expect(shareQuestions("글", value)).resolves.toEqual({ kind: "copied", problem: "failed" });
    expect(webShare).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith("글");
  });

  it("브라우저에서는 기다리지 않고 바로 Web Share 를 연다", async () => {
    const webShare = vi.fn(async () => {});
    const { writeText, value } = deps({ webShare });

    const result = shareQuestions("글", value);
    // 누른 직후에만 열 수 있어 첫 await 전에 불려야 한다
    expect(webShare).toHaveBeenCalledWith({ title: "계약 전 중개사 확인 질문", text: "글" });
    await expect(result).resolves.toEqual({ kind: "shared" });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("브라우저에서 취소하면 복사하지 않는다", async () => {
    const { writeText, value } = deps({ webShare: abort });

    await expect(shareQuestions("글", value)).resolves.toEqual({ kind: "cancelled" });
    expect(writeText).not.toHaveBeenCalled();
  });

  it.each([
    ["지원하지 않으면", null, "unsupported"],
    ["실패하면", fail, "failed"],
  ] as const)("Web Share 를 %s 복사한다", async (_name, webShare, problem) => {
    const { writeText, value } = deps({ webShare });

    await expect(shareQuestions("글", value)).resolves.toEqual({ kind: "copied", problem });
    expect(writeText).toHaveBeenCalledWith("글");
  });

  it.each([
    ["앱 공유 실패", { appShare: fail }, "failed"],
    ["Web Share 실패", { webShare: fail }, "failed"],
    ["Web Share 미지원", {}, "unsupported"],
  ] as const)("%s에 복사도 막히면 직접 복사로 넘긴다", async (_name, patch, problem) => {
    const { value } = deps({ ...patch, clipboard: undefined });

    await expect(shareQuestions("글", value)).resolves.toEqual({ kind: "manual", problem });
  });
});

describe("실행 환경의 공유 수단", () => {
  it("브라우저는 Web Share 가 있을 때만 쓴다", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", {});
    expect(currentShareDeps()).toEqual({ appShare: null, webShare: null, clipboard: undefined });

    vi.stubGlobal("navigator", { share: async () => {} });
    expect(currentShareDeps().webShare).not.toBeNull();
  });

  it("앱에서는 30초가 지나도 공유 응답을 기다리고 5분 뒤에 포기한다", async () => {
    vi.useFakeTimers();
    const postMessage = vi.fn();
    vi.stubGlobal("window", { ReactNativeWebView: { postMessage } });
    vi.stubGlobal("navigator", {});
    const settled = vi.fn();

    const { appShare } = currentShareDeps();
    appShare?.({ message: "글" }).catch(settled);
    expect(JSON.parse(postMessage.mock.calls[0]?.[0])).toMatchObject({ type: "share", payload: { message: "글" } });

    await vi.advanceTimersByTimeAsync(APP_SHARE_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
  });
});

describe("결과 안내", () => {
  it.each([{ kind: "shared" }, { kind: "cancelled" }] as const)("$kind 는 알리지 않는다", (outcome) => {
    expect(questionNotice(outcome, 4)).toBeNull();
  });

  it.each<[QuestionOutcome, string, boolean]>([
    [{ kind: "copied", problem: null }, "중개사에게 물어볼 질문 4개를 복사했어요.", false],
    [{ kind: "copied", problem: "unsupported" }, "이 환경에서는 공유를 지원하지 않아 질문 4개를 복사했어요.", false],
    [{ kind: "copied", problem: "failed" }, "공유하지 못해 질문 4개를 복사했어요.", false],
    [{ kind: "manual", problem: null }, "자동 복사가 막혀 있어요. 아래 글을 직접 복사해 주세요.", true],
    [
      { kind: "manual", problem: "unsupported" },
      "이 환경에서는 공유를 지원하지 않고 자동 복사도 막혀 있어요. 아래 글을 직접 복사해 주세요.",
      true,
    ],
    [
      { kind: "manual", problem: "failed" },
      "공유하지 못했고 자동 복사도 막혀 있어요. 아래 글을 직접 복사해 주세요.",
      true,
    ],
  ])("%o 를 알린다", (outcome, message, showText) => {
    expect(questionNotice(outcome, 4)).toEqual({ message, showText });
  });
});

describe("올린 계약서의 질문 버튼", () => {
  const render = (findings: ReturnType<typeof sampleContractDetail>["findings"]) =>
    renderToStaticMarkup(createElement(ContractFindings, { findings }));

  it("특약이 있으면 질문 전체 복사와 공유 버튼을 특약 카드보다 먼저 보여 준다", () => {
    const html = render(sampleContractDetail().findings);
    const positions = ["법률 자문이 아닌 검토 보조", "질문 전체 복사", ">공유</button>", "중개사에게 물어볼 질문"].map(
      (text) => html.indexOf(text),
    );

    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("특약이 없으면 버튼을 만들지 않는다", () => {
    expect(render([])).not.toContain("<button");
  });
});
