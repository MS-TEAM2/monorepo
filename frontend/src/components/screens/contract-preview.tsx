"use client";

import { useCallback, useSyncExternalStore } from "react";

import { exampleContractLines, previewKind } from "@/lib/contract-preview";
import { createContractFields } from "@/lib/mock/startup/data";

const noSubscribe = () => () => {};

/**
 * S07 원본 미리보기.
 * - example: 미리 만든 예시 계약서를 보여 준다. 고른 파일은 분석하지 않았으므로 따로 접어 둔다.
 * - server: 이 브라우저에서 올린 파일이 메모리에 남아 있으면 보여 준다.
 */
export function ContractPreview({ source, files }: { source: "example" | "server"; files: readonly File[] }) {
  return (
    <section aria-label="계약서 원본" className="space-y-2">
      {source === "example" && (
        <details className="rounded-2xl border border-border bg-card px-4">
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-primary">
            예시 계약서 원문 보기
          </summary>
          <div className="space-y-2 pb-4">
            <p className="text-xs text-ink-500">직접 만든 가상 문장이에요. 실제 계약서가 아니에요.</p>
            <ol className="space-y-2 rounded-xl bg-secondary p-3 text-sm leading-relaxed text-foreground">
              {exampleContractLines(createContractFields()).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          </div>
        </details>
      )}

      {files.length > 0 ? (
        <details className="rounded-2xl border border-border bg-card px-4">
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-primary">
            {source === "example" ? "내가 고른 파일 보기 · 분석 안 됨" : `내가 올린 파일 보기 (${files.length}개)`}
          </summary>
          <div className="space-y-3 pb-4">
            <p className="text-xs text-ink-500">
              {source === "example" && "아래 조건은 이 파일에서 읽은 값이 아니에요. "}이 브라우저 안에서만 보여 주고,
              새로고침하면 사라져요.
            </p>
            <ol className="space-y-3">
              {files.map((file, index) => (
                <li key={`${index}-${file.name}`} className="space-y-1">
                  <p className="text-sm font-bold break-all text-foreground">
                    {index + 1}. {file.name}
                  </p>
                  <FilePreview file={file} />
                </li>
              ))}
            </ol>
          </div>
        </details>
      ) : (
        source === "server" && (
          <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-500">
            원본 미리보기가 없어요. 올린 파일은 올린 브라우저 안에만 잠시 두고, 새로고침하면 사라져요. 아래 근거 문장을
            확인해 주세요.
          </p>
        )
      )}
    </section>
  );
}

function FilePreview({ file }: { file: File }) {
  const pdfViewerEnabled = useSyncExternalStore(
    noSubscribe,
    () => navigator.pdfViewerEnabled === true,
    () => false,
  );
  // 화면에 붙을 때 주소를 만들고 떨어질 때 지운다
  const attach = useCallback(
    (node: HTMLImageElement | HTMLIFrameElement | null) => {
      if (!node) return;
      const url = URL.createObjectURL(file);
      node.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );
  const kind = previewKind(file.type, pdfViewerEnabled);
  if (kind === "image") {
    return (
      // 브라우저 메모리의 파일이라 next/image 를 쓸 수 없다
      // eslint-disable-next-line @next/next/no-img-element
      <img ref={attach} alt={`${file.name} 미리보기`} className="w-full rounded-xl border border-border" />
    );
  }
  if (kind === "pdf") {
    return (
      <iframe ref={attach} title={`${file.name} 미리보기`} className="h-96 w-full rounded-xl border border-border" />
    );
  }
  return (
    <p className="rounded-xl bg-secondary px-3 py-2 text-sm text-ink-500">
      이 화면에서는 이 파일을 미리 볼 수 없어요. 휴대폰이나 PC의 원본 파일을 확인해 주세요.
    </p>
  );
}
