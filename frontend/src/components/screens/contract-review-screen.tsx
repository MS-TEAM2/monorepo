"use client";

import { useSyncExternalStore } from "react";

import { ContractServerReview } from "@/components/screens/contract-server-review";
import { PageShell } from "@/components/screens/page-shell";
import { useStartup } from "@/components/screens/startup-provider";
import { useContractFallbacks } from "@/components/screens/use-contract-fallbacks";
import { parseContractIdQuery } from "@/lib/routes";

const noSubscribe = () => () => {};

/**
 * S07 /contract/review?id= (contractReviewHref). 그 계약의 조건 확인(A16·A17)이다.
 * `id`가 없거나 형식이 틀리면 새로 올리기를 안내한다. 정적 HTML 에서는 주소를 알 수 없어 그리지 않는다.
 */
export function ContractReviewScreen() {
  const { onShowExample, onUploadNew, onReupload } = useContractFallbacks();
  const draft = useStartup().contractDraft;
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => null,
  );
  if (search === null) return null;
  const contractId = parseContractIdQuery(new URLSearchParams(search))?.contractId ?? null;
  return (
    <PageShell back={{ fallbackHref: "/contract", label: "처음으로" }}>
      <ContractServerReview
        key={contractId}
        contractId={contractId}
        files={draft && draft.contractId === contractId ? draft.files : []}
        {...{ onShowExample, onUploadNew, onReupload }}
      />
    </PageShell>
  );
}
