import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const sticky = vi.hoisted(() => ({ children: null as ReactNode }));

vi.mock("@/components/screens/sticky-actions", () => ({
  StickyActions: ({ children }: { children: ReactNode }) => {
    sticky.children = children;
    return null;
  },
}));
vi.mock("motion/react", async (importOriginal) => {
  const { createElement } = await import("react");
  const original = await importOriginal<typeof import("motion/react")>();
  return {
    ...original,
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
    motion: new Proxy(original.motion, {
      get: (target, tag) =>
        typeof tag === "string"
          ? ({ children }: { children: ReactNode }) => createElement(tag, null, children)
          : Reflect.get(target, tag),
    }),
  };
});
vi.mock("@/lib/use-session", async () => {
  const session = await import("@/lib/session");
  return { useSessionStatus: session.getSessionStatus, useSessionVersion: session.getSessionVersion };
});
vi.mock("@/lib/api/contracts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/contracts")>()),
  createContract: vi.fn(),
}));

import { ContractUpload } from "@/components/screens/contract-upload";
import { createContract } from "@/lib/api/contracts";
import { saveSession, type SessionStorageLike } from "@/lib/session";
import { beginGlobalNavigation, forgetAllTabState, stashTabValue } from "@/lib/tab-state";

type Click = () => void | Promise<void>;
type ActionProps = { children?: ReactNode; onClick?: Click; "data-coach"?: string };

function findSubmit(node: ReactNode): Click | null {
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue;
    const props = child.props as ActionProps;
    if (child.type === "button" && props["data-coach"] === "contract-submit") return props.onClick ?? null;
    const nested = findSubmit(props.children);
    if (nested) return nested;
  }
  return null;
}

function readyUpload(onAccepted: (draft: unknown) => void): Click {
  const file = new File(["sample"], "sample.pdf", { type: "application/pdf" });
  beginGlobalNavigation(null, 0);
  stashTabValue("contract.consents", [true, true, true]);
  stashTabValue("contract.files", [file]);
  sticky.children = null;
  renderToStaticMarkup(createElement(ContractUpload, { diagnosisId: null, onShowExample: vi.fn(), onAccepted }));
  const action = findSubmit(sticky.children);
  if (!action) throw new Error("계약서 올리기 버튼을 찾지 못했습니다");
  return action;
}

function loginAsA() {
  const data = new Map<string, string>();
  const storage: SessionStorageLike = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
  vi.stubGlobal("window", { localStorage: storage, dispatchEvent: vi.fn() });
  saveSession({ token: "account-a", expires_at: "2030-01-01T00:00:00Z" });
}

afterEach(() => {
  forgetAllTabState();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("계약서 올리기 중 계정 교체", () => {
  it("A15 응답이 B 로그인 뒤 도착하면 A 계약을 B의 화면 상태에 적용하지 않는다", async () => {
    loginAsA();
    const onAccepted = vi.fn();
    const submit = readyUpload(onAccepted);
    let finish: (result: { id: string; status: "processing"; step: "ocr" }) => void = () => {};
    vi.mocked(createContract).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    const pending = submit();
    expect(createContract).toHaveBeenCalledTimes(1);
    saveSession({ token: "account-b", expires_at: "2030-01-01T00:00:00Z" });
    finish({ id: "contract-a", status: "processing", step: "ocr" });
    await pending;

    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("B로 바뀌기 전의 버튼 핸들러는 A 파일을 B 토큰으로 전송하지 않는다", async () => {
    loginAsA();
    const submit = readyUpload(vi.fn());
    saveSession({ token: "account-b", expires_at: "2030-01-01T00:00:00Z" });

    await submit();

    expect(createContract).not.toHaveBeenCalled();
  });
});
