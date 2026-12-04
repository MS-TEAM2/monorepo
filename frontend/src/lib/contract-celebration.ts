/**
 * 계약서 검토 완료 축하 (SCRUM-372).
 * 조건 확인(S07)에서 처음 저장하면 그 계약 ID 를 이 탭에 잠깐 남기고, 결과 화면(S08)이 열릴 때 꺼내 한 번만 축하한다.
 * 저장과 축하가 다른 화면이라 주소에 남기지 않는다(새로고침·공유한 주소에서 다시 뜨지 않게).
 */
const KEY = "ax.contract-celebrate";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** 처음 확인을 마친 계약을 남긴다. 저장소를 못 쓰면 축하 없이 넘어간다 */
export function markContractCelebration(contractId: string): void {
  try {
    storage()?.setItem(KEY, contractId);
  } catch {
    // 축하는 덤이다. 저장하지 못해도 흐름은 그대로 간다
  }
}

/** 이 계약을 축하할 차례인지. 읽기만 하므로 여러 번 불러도 된다 */
export function hasContractCelebration(contractId: string): boolean {
  try {
    return storage()?.getItem(KEY) === contractId;
  } catch {
    return false;
  }
}

/** 축하를 띄웠으면 표시를 지워 새로고침하거나 다시 열 때 또 뜨지 않게 한다 */
export function clearContractCelebration(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // 지우지 못해도 이 탭을 닫으면 사라진다
  }
}
