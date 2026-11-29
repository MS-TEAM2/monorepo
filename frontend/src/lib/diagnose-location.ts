import type { SelectedAddress } from "@/lib/address/select";
import type { Neighborhood } from "@/lib/mock/startup/types";

/**
 * 진단 입력 1단계(탐색 정보)에서 주소 검색으로 고른 위치를 진단 계산에 쓸 동네로 바꾼다 (SCRUM-128).
 * 지금 진단 계산은 예시 동네 데이터만 있으므로 구·동 이름이 같은 예시 동네를 찾는다.
 * 없으면 null 이고, 화면은 지어낸 수치를 보여 주지 않도록 다음 단계로 넘어가지 않는다.
 * 실제 진단 API(A11)가 붙으면 좌표와 행정동 코드를 그대로 보내므로 이 함수는 필요 없어진다.
 */
export function matchSampleNeighborhood(
  address: Pick<SelectedAddress, "guName" | "dongName">,
  neighborhoods: readonly Neighborhood[],
): Neighborhood | null {
  return neighborhoods.find((n) => n.gu === address.guName && n.shortName === address.dongName) ?? null;
}
