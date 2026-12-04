import { afterEach, describe, expect, it, vi } from "vitest";

import { queuePushRoute, routeToUrl, subscribePushRoute, takePushRoute } from "../src/lib/push-route";

const id = "0b7e6c3a-5d2f-4c1e-9a8b-1234567890ab";

afterEach(() => {
  takePushRoute();
});

describe("push-route", () => {
  it("계약서 결과 알림의 경로를 보관했다가 한 번만 꺼낸다", () => {
    queuePushRoute({ kind: "contract_result", result: "completed", contract_id: id });

    expect(takePushRoute()).toBe(`/contract/review?id=${id}`);
    expect(takePushRoute()).toBeNull();
  });

  it("알 수 없는 알림이나 우리 화면이 아닌 값은 무시한다", () => {
    queuePushRoute({ kind: "open_url", url: "https://evil.example" });
    queuePushRoute({ kind: "contract_result", result: "completed", contract_id: "../admin" });
    queuePushRoute(undefined);

    expect(takePushRoute()).toBeNull();
  });

  it("경로가 정해지면 구독자에게 알린다", () => {
    const listener = vi.fn();
    const unsubscribe = subscribePushRoute(listener);

    queuePushRoute({ kind: "hourly_reminder" });
    unsubscribe();
    queuePushRoute({ kind: "hourly_reminder" });

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("경로는 웹 주소의 같은 origin 에 붙는다", () => {
    expect(routeToUrl("http://192.168.0.5:3000", "/contract")).toBe("http://192.168.0.5:3000/contract");
    expect(routeToUrl("https://app.example.com/", `/contract/review?id=${id}`)).toBe(
      `https://app.example.com/contract/review?id=${id}`,
    );
  });
});
