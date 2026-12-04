import { describe, expect, it } from "vitest";

import {
  ALL_STORE_KINDS,
  filterStoresByKind,
  noStoreKindShown,
  toggleStoreKind,
  type StoreKindFilter,
} from "@/lib/store-kind-filter";

const stores = [
  { id: "a1", status: "active" as const },
  { id: "c1", status: "closed_1y" as const },
  { id: "a2", status: "active" as const },
];
const ids = (list: readonly { id: string }[]) => list.map((s) => s.id);

describe("filterStoresByKind", () => {
  it("둘 다 켜면 받은 배열을 그대로 돌려준다", () => {
    expect(filterStoresByKind(stores, ALL_STORE_KINDS)).toBe(stores);
  });

  it("영업만 켜면 영업 매장만 남는다", () => {
    expect(ids(filterStoresByKind(stores, { active: true, closed_1y: false }))).toEqual(["a1", "a2"]);
  });

  it("폐업만 켜면 폐업 자리만 남는다", () => {
    expect(ids(filterStoresByKind(stores, { active: false, closed_1y: true }))).toEqual(["c1"]);
  });

  it("둘 다 끄면 아무것도 남지 않는다", () => {
    expect(filterStoresByKind(stores, { active: false, closed_1y: false })).toEqual([]);
  });
});

describe("toggleStoreKind", () => {
  it("누른 종류만 뒤집고 다른 종류는 그대로 둔다", () => {
    const off = toggleStoreKind(ALL_STORE_KINDS, "active");
    expect(off).toEqual({ active: false, closed_1y: true });
    expect(toggleStoreKind(off, "active")).toEqual(ALL_STORE_KINDS);
  });

  it("둘 다 끌 수 있고 다시 켤 수 있다", () => {
    const none: StoreKindFilter = toggleStoreKind(toggleStoreKind(ALL_STORE_KINDS, "active"), "closed_1y");
    expect(noStoreKindShown(none)).toBe(true);
    expect(noStoreKindShown(toggleStoreKind(none, "closed_1y"))).toBe(false);
  });
});
