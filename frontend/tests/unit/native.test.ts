import { describe, expect, it } from "vitest";

import { scannedImageToFile, supportsNativeScan } from "@/lib/native";

describe("supportsNativeScan", () => {
  it("브라우저(null)와 bridgeVersion 2 이하 앱은 스캐너를 쓰지 않는다", () => {
    expect(supportsNativeScan(null)).toBe(false);
    expect(supportsNativeScan({ platform: "ios", appVersion: "0.1.0", bridgeVersion: 2 })).toBe(false);
    expect(supportsNativeScan({ platform: "android", appVersion: "0.2.0", bridgeVersion: 3 })).toBe(true);
  });
});

describe("scannedImageToFile", () => {
  it("base64 를 찍은 순서 이름의 JPEG 파일로 바꾼다 (data: 머리말도 받는다)", async () => {
    const base64 = btoa("abc");
    const file = scannedImageToFile(`data:image/jpeg;base64,${base64}`, 1, 0);

    expect(file.name).toBe("계약서-스캔-2.jpg");
    expect(file.type).toBe("image/jpeg");
    expect(await file.text()).toBe("abc");
  });
});
