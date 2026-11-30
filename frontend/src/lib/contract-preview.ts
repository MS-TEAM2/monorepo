/**
 * S07 계약서 원본 미리보기 (Notion 계약서 기획 R10). 파일은 브라우저 메모리에만 두고 저장·전송하지 않는다.
 */

export type PreviewKind = "image" | "pdf" | "unsupported";

/** PDF 는 브라우저에 내장 보기가 있을 때만 그린다. 안드로이드 웹뷰에는 없다 */
export function previewKind(type: string, pdfViewerEnabled: boolean): PreviewKind {
  if (type === "image/jpeg" || type === "image/png") return "image";
  return type === "application/pdf" && pdfViewerEnabled ? "pdf" : "unsupported";
}

/** 예시 계약서 본문. 조건의 근거 문장을 차례로 놓고 같은 문장은 한 번만 쓴다 */
export function exampleContractLines(fields: readonly { src: string }[]): string[] {
  return [...new Set(fields.map((field) => field.src).filter((src) => src !== ""))];
}
