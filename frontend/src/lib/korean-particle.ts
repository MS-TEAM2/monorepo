/**
 * 이름 뒤에 붙는 조사 `로`·`으로`를 고른다. 받침이 없거나 ㄹ 받침이면 `로`, 그 밖의 받침이면 `으로`.
 * 예: 카페로, 패스트푸드로, 한식으로, 호프·치킨으로. 한글로 끝나지 않으면 `(으)로`.
 */
export function particleRo(name: string): string {
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  if (Number.isNaN(code) || code < 0 || code > 11171) return "(으)로";
  const final = code % 28;
  return final === 0 || final === 8 ? "로" : "으로";
}
