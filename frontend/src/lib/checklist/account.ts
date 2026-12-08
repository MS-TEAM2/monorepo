import {
  deleteChecklistRecord,
  getChecklistRecord,
  putChecklistRecord,
  type ChecklistRecordDto,
  type ChecklistRecordRequest,
  type ChecklistRecordResponse,
} from "@/lib/api/checklist";
import {
  clearChecklistRecord,
  loadChecklistRecord,
  saveChecklistRecord,
  toChecklistRecord,
  type ChecklistRecord,
} from "@/lib/checklist/progress";
import { readDemo, usesChecklist } from "@/lib/coach-demo";
import { getSessionStatus, getSessionVersion } from "@/lib/session";

/**
 * 체크리스트 기록의 계정 저장 (스펙 specs/opening-checklist R5, SCRUM-277, A35·A36·A37).
 *
 * - 로그인 전: 지금처럼 이 브라우저에만 저장한다(progress.ts).
 * - 로그인 후: 이 브라우저에도 저장하고 계정에도 저장한다. 계정 저장이 실패해도 이 기기에서는 이어진다.
 * - 로그인 중 바꾼 기록은 계정에 저장될 때까지 이 브라우저 기록에 `unsynced` 표시를 둔다(SCRUM-287).
 *   탭을 닫거나 숨길 때는 모아 둔 저장을 keepalive 요청으로 바로 보낸다.
 * - 로그인한 채 체크리스트를 열면(합의 2026-12-02)
 *   - 이 브라우저 기록에 `unsynced` 표시가 있으면 그 기록을 계정에 올린다. 계정 저장이 실패했거나
 *     보내기 전에 탭을 닫아 계정 기록이 예전 값이기 때문이다(SCRUM-287, 아래 규칙의 예외).
 *   - 계정 기록이 있으면 계정 기록을 쓴다(다른 기기에서 이어 보기). 업종이 달라도 합치지 않는다(사용자당 1업종).
 *   - 계정 기록이 없고 이 브라우저 기록만 있으면 그 기록을 계정에 한 번 올린다.
 * - 로그인이 끝난 뒤에는 모아 둔 저장을 보내지 않는다.
 * - 로그인이 끝나면(로그아웃·탈퇴·세션 만료) 이 브라우저 기록을 지운다(lib/session.ts clearSession, SCRUM-288).
 *   남기면 계정 기록이 없는 다른 계정이 로그인할 때 앞 사용자의 기록이 그 계정에 올라간다.
 * - 모두 체크했을 때의 축하 표시(celebrated)는 계정 형식에 없어서 이 브라우저에만 둔다.
 * - 사용법 따라 해보기(체크리스트 데모) 중에는 계정을 건드리지 않는다. 데모가 끝나면 이 브라우저 기록을 되돌린다.
 */

/** 화면 기록 → A36 요청 본문. 중복을 없애고 정렬한다(서버도 같은 일을 한다) */
export function toChecklistRecordRequest(record: ChecklistRecord): ChecklistRecordRequest {
  return {
    category_id: record.category,
    report_type: record.reportType,
    conditions: [...new Set(record.conditions)].sort(),
    done: [...new Set(record.done)].sort(),
  };
}

/**
 * A35 기록 → 화면 기록. 이 화면이 모르는 업종이면 null, 모르는 조건·잘못된 id 는 버린다.
 * 축하 표시는 이 브라우저 기록이 같은 업종이고 이미 보여 줬을 때만 이어간다
 */
export function fromChecklistRecordDto(
  dto: ChecklistRecordDto | null,
  local: ChecklistRecord | null,
): ChecklistRecord | null {
  if (!dto) return null;
  const record = toChecklistRecord({
    category: dto.category_id,
    reportType: dto.report_type,
    conditions: dto.conditions,
    done: dto.done,
  });
  if (!record) return null;
  return local?.celebrated && local.category === record.category ? { ...record, celebrated: true } : record;
}

/** 계정 기록과 이 브라우저 기록 중 무엇을 쓸지. upload 면 이 브라우저 기록을 계정에 올린다 */
export function resolveAccountRecord(
  server: ChecklistRecord | null,
  local: ChecklistRecord | null,
): { record: ChecklistRecord | null; upload: boolean } {
  // 계정에 아직 저장되지 않은 변경이 있으면 계정 기록보다 새롭다 (SCRUM-287)
  if (local?.unsynced) return { record: local, upload: true };
  if (server) return { record: server, upload: false };
  return { record: local, upload: local !== null };
}

/** 계정에 저장됐다는 뜻으로 미반영 표시를 뗀다 */
function synced(record: ChecklistRecord): ChecklistRecord {
  const { unsynced: _unsynced, ...rest } = record;
  return rest;
}

/** 두 기록이 화면에서 같은지(순서·중복은 따지지 않는다) */
export function sameChecklistRecord(a: ChecklistRecord | null, b: ChecklistRecord | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    JSON.stringify(toChecklistRecordRequest(a)) === JSON.stringify(toChecklistRecordRequest(b)) &&
    Boolean(a.celebrated) === Boolean(b.celebrated)
  );
}

function inChecklistDemo(): boolean {
  try {
    const demo = readDemo(window.sessionStorage);
    return demo !== null && usesChecklist(demo.flow);
  } catch {
    return false;
  }
}

/** 지금 계정에 저장할지. 로그인했고 체크리스트 데모 중이 아닐 때 */
export function accountSyncEnabled(): boolean {
  return typeof window !== "undefined" && getSessionStatus() === "logged_in" && !inChecklistDemo();
}

export type AccountLoadResult =
  | {
      status: "loaded";
      record: ChecklistRecord | null;
      /** 계정 기록을 쓸 때 그 기록의 마지막 저장 시각(A35 updated_at). 이 브라우저 기록을 올렸으면 올린 결과의 시각 */
      updatedAt: string | null;
    }
  | { status: "failed" }
  | { status: "stale" };

type LoadOptions = {
  local?: ChecklistRecord | null;
  signal?: AbortSignal;
  request?: (signal?: AbortSignal) => Promise<ChecklistRecordResponse>;
  upload?: (body: ChecklistRecordRequest) => Promise<ChecklistRecordResponse>;
  saveLocal?: (record: ChecklistRecord) => void;
  /**
   * 불러오는 동안 사용자가 바꿨는지. true 면 이 브라우저 기록을 덮거나 예전 기록을 올리지 않는다.
   * 지금 화면의 값이 더 새롭고, 그 값은 저장(checklistSync)이 따로 보낸다 (SCRUM-287)
   */
  isStale?: () => boolean;
  /** 요청을 시작한 계정과 현재 계정이 같은지 확인한다. 테스트에서는 세대를 주입한다. */
  sessionVersion?: () => number;
};

/**
 * 로그인한 채 체크리스트를 열 때 계정 기록을 불러온다(A35).
 * 계정 기록을 쓰면 이 브라우저에도 남기고, 계정 기록이 없으면 이 브라우저 기록을 올린다(A36).
 * 조회에 실패하면 failed: 화면은 이 브라우저 기록으로 그대로 보여 준다.
 */
export async function loadAccountChecklistRecord({
  local = loadChecklistRecord(),
  signal,
  request = getChecklistRecord,
  upload = putChecklistRecord,
  saveLocal = saveChecklistRecord,
  isStale = () => false,
  sessionVersion = getSessionVersion,
}: LoadOptions = {}): Promise<AccountLoadResult> {
  const startedSession = sessionVersion();
  const sessionChanged = () => signal?.aborted === true || sessionVersion() !== startedSession;
  let dto: ChecklistRecordDto | null;
  try {
    dto = (await request(signal)).record;
  } catch {
    return { status: sessionChanged() ? "stale" : "failed" };
  }
  if (sessionChanged()) return { status: "stale" };
  const server = fromChecklistRecordDto(dto, local);
  const { record, upload: shouldUpload } = resolveAccountRecord(server, local);
  let updatedAt = shouldUpload ? null : (dto?.updated_at ?? null);
  if (!record || isStale()) return { status: "loaded", record, updatedAt };
  if (shouldUpload) {
    try {
      updatedAt = (await upload(toChecklistRecordRequest(record))).record?.updated_at ?? null;
      if (sessionChanged()) return { status: "stale" };
      // 올린 사이에 바뀌지 않았을 때만 미반영 표시를 뗀다
      if (!isStale()) saveLocal(synced(record));
    } catch {
      if (sessionChanged()) return { status: "stale" };
      // 올리지 못하면 미반영 표시가 남아 다음에 열 때 다시 올린다
    }
    return { status: "loaded", record: synced(record), updatedAt };
  }
  if (sessionChanged()) return { status: "stale" };
  saveLocal(record);
  return { status: "loaded", record, updatedAt };
}

type SyncDeps = {
  enabled: () => boolean;
  /** 저장·삭제를 예약한 계정의 세대. 실제 화면은 session.ts 값을 쓴다. */
  sessionVersion?: () => number;
  put: (body: ChecklistRecordRequest, options?: { keepalive?: boolean }) => Promise<unknown>;
  remove: () => Promise<unknown>;
  saveLocal: (record: ChecklistRecord) => void;
  clearLocal: () => void;
  /** 체크를 연달아 누를 때 마지막 값만 보내려고 기다리는 시간 */
  delayMs: number;
};

export type ChecklistSync = {
  /** 기록을 저장한다. 이 브라우저에는 바로, 계정에는 잠시 모았다가 마지막 값만 보낸다 */
  save: (record: ChecklistRecord) => void;
  /** 기록을 지운다(업종을 바꿀 때). 계정 기록도 지운다(A37) */
  clear: () => void;
  /** 모아 둔 저장을 바로 보낸다. 화면을 떠날 때 부르고, 탭을 닫거나 숨길 때는 keepalive 로 부른다 */
  flush: (options?: { keepalive?: boolean }) => Promise<void>;
  /** 저장·삭제할 때마다 1씩 는다. 불러오는 동안 사용자가 바꿨는지 알아보려는 것 */
  revision: () => number;
  /** 계정 저장이 실패하면 오류와 함께 알린다. 연달아 실패하면 처음 한 번만 알린다. 해제 함수를 돌려준다 */
  onError: (listener: (error: unknown) => void) => () => void;
};

export function createChecklistSync({
  enabled,
  sessionVersion = () => 0,
  put,
  remove,
  saveLocal,
  clearLocal,
  delayMs,
}: SyncDeps): ChecklistSync {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { record: ChecklistRecord; session: number } | null = null;
  let queue: Promise<void> = Promise.resolve();
  let revision = 0;
  let failing = false;
  const listeners = new Set<(error: unknown) => void>();

  const cancelTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  // 요청은 보낸 순서대로 하나씩 보낸다. 늦게 보낸 저장이 먼저 끝나 이전 값으로 덮이지 않게 한다
  const enqueue = (task: () => Promise<unknown>) => {
    queue = queue.then(task).then(
      () => {
        failing = false;
      },
      (error: unknown) => {
        if (!failing) listeners.forEach((listener) => listener(error));
        failing = true;
      },
    );
    return queue;
  };
  const flush = (options?: { keepalive?: boolean }) => {
    cancelTimer();
    const job = pending;
    pending = null;
    if (!job) return queue;
    const sentRevision = revision;
    return enqueue(async () => {
      // 로그아웃 후 다른 계정이 이미 로그인했어도 이전 계정의 대기 작업은 보내지 않는다.
      if (!enabled() || sessionVersion() !== job.session) return;
      const body = toChecklistRecordRequest(job.record);
      try {
        await (options ? put(body, options) : put(body));
      } catch (error) {
        if (sessionVersion() !== job.session) return;
        throw error;
      }
      // 보낸 뒤에 더 바꾸지 않았으면 이 브라우저 기록의 미반영 표시를 뗀다
      if (enabled() && sessionVersion() === job.session && revision === sentRevision) saveLocal(job.record);
    });
  };

  return {
    save(record) {
      revision += 1;
      if (!enabled()) {
        saveLocal(record);
        return;
      }
      // 계정에 저장될 때까지 미반영으로 둔다. 보내기 전에 탭을 닫거나 저장이 실패해도 다음에 열 때 올린다
      saveLocal({ ...record, unsynced: true });
      pending = { record: synced(record), session: sessionVersion() };
      cancelTimer();
      timer = setTimeout(() => void flush(), delayMs);
    },
    clear() {
      revision += 1;
      clearLocal();
      pending = null;
      cancelTimer();
      if (enabled()) {
        const startedSession = sessionVersion();
        void enqueue(async () => {
          if (!enabled() || sessionVersion() !== startedSession) return;
          try {
            await remove();
          } catch (error) {
            if (sessionVersion() !== startedSession) return;
            throw error;
          }
        });
      }
    },
    flush,
    revision: () => revision,
    onError(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** 화면이 쓰는 저장. 로그인 여부는 저장할 때마다 확인한다 */
export const checklistSync: ChecklistSync = createChecklistSync({
  enabled: accountSyncEnabled,
  sessionVersion: getSessionVersion,
  put: putChecklistRecord,
  remove: deleteChecklistRecord,
  saveLocal: (record) => saveChecklistRecord(record),
  clearLocal: () => clearChecklistRecord(),
  delayMs: 600,
});
