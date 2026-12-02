import type { ChecklistRecordDto } from "@/lib/api/checklist";
import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";

/**
 * 체크리스트 기록 예시 (A35·A36·A37). 계정 기록을 이 브라우저의 별도 키에 흉내 낸다.
 * 이 브라우저 기록(jcs.checklist.v1)과 따로 두어 "다른 기기에서 저장한 계정 기록"을 확인할 수 있다.
 */
const MOCK_RECORD_KEY = "jcs.mock.checklist-record.v1";

// api/checklist.ts 의 값을 불러오면 API 클라이언트와 서로 불러 순환한다. 주소는 같은 값을 직접 쓴다
const CHECKLIST_RECORD_PATH = "/api/v1/checklist-record";

function readMockRecord(): ChecklistRecordDto | null {
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(MOCK_RECORD_KEY);
    return raw ? (JSON.parse(raw) as ChecklistRecordDto) : null;
  } catch {
    return null;
  }
}

function writeMockRecord(record: ChecklistRecordDto | null): void {
  try {
    if (record === null) window.localStorage.removeItem(MOCK_RECORD_KEY);
    else window.localStorage.setItem(MOCK_RECORD_KEY, JSON.stringify(record));
  } catch {
    // 저장하지 못하면 다음 조회에서 기록이 없다
  }
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

defineMock("GET", CHECKLIST_RECORD_PATH, ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  return { record: readMockRecord() };
});

// 서버처럼 중복을 없애고 done 을 정렬해 저장한다. 업종이 없으면 422 validation_error
defineMock("PUT", CHECKLIST_RECORD_PATH, ({ authenticated, body }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  const value = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (typeof value.category_id !== "string" || value.category_id.length === 0) {
    throw new ApiError("validation", 422, "validation_error");
  }
  const reportType = value.report_type;
  const record: ChecklistRecordDto = {
    category_id: value.category_id,
    report_type:
      reportType === "일반음식점" || reportType === "휴게음식점" || reportType === "제과점" ? reportType : null,
    conditions: [...new Set(stringList(value.conditions))],
    done: [...new Set(stringList(value.done))].sort(),
    updated_at: new Date().toISOString(),
  };
  writeMockRecord(record);
  return { record };
});

defineMock("DELETE", CHECKLIST_RECORD_PATH, ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  writeMockRecord(null);
  return null;
});
