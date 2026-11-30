"use client";

import { useSyncExternalStore } from "react";

import { ContractReviewDemo } from "@/components/contract-review-demo";
import { ContractServerReview } from "@/components/screens/contract-server-review";
import { PageShell } from "@/components/screens/page-shell";
import { useStartup } from "@/components/screens/startup-provider";
import { useGoScreen } from "@/components/screens/use-go-screen";
import { createContractFields } from "@/lib/mock/startup/data";
import { parseContractIdQuery } from "@/lib/routes";

const noSubscribe = () => () => {};

/**
 * S07 /contract/review. `?id=`(contractReviewHref)가 있으면 그 계약의 조건 확인(A16·A17),
 * 없으면 시연 화면(SCRUM-153)이다. 정적 HTML 에서는 어느 쪽인지 알 수 없어 그리지 않는다.
 */
export function ContractReviewScreen() {
  const go = useGoScreen();
  const s = useStartup();
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => null,
  );
  if (search === null) return null;
  const query = new URLSearchParams(search);
  if (!query.has("id")) return <ContractReviewDemo />;
  const contractId = parseContractIdQuery(query)?.contractId ?? null;
  const draft = s.contractDraft;
  return (
    <PageShell>
      <ContractServerReview
        key={contractId}
        contractId={contractId}
        files={draft && draft.contractId === contractId ? draft.files : []}
        onShowExample={() => {
          s.startNewContract();
          s.setContractFields(createContractFields());
          s.setContractDraft({ files: [], diagnosisId: null, contractId: null });
          s.setContractStage("review");
          go("contract");
        }}
        onUploadNew={() => {
          s.startNewContract();
          go("contract");
        }}
      />
    </PageShell>
  );
}
