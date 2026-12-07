"use client";

import { useSyncExternalStore } from "react";

import { ContractServerResult } from "@/components/screens/contract-server-result";
import { PageShell } from "@/components/screens/page-shell";
import { useContractFallbacks } from "@/components/screens/use-contract-fallbacks";
import { parseContractIdQuery } from "@/lib/routes";

const noSubscribe = () => () => {};

/** S08 /contract/result?id= (contractResultHref). 정적 HTML 에서는 주소를 알 수 없어 그리지 않는다. */
export function ContractResultScreen() {
  const { onShowExample, onUploadNew, onReupload, onStartDiagnosis } = useContractFallbacks();
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => null,
  );
  if (search === null) return null;
  const contractId = parseContractIdQuery(new URLSearchParams(search))?.contractId ?? null;
  return (
    <PageShell back={{ fallbackHref: "/contract", label: "처음으로" }}>
      <ContractServerResult
        key={contractId}
        contractId={contractId}
        {...{ onShowExample, onUploadNew, onReupload, onStartDiagnosis }}
      />
    </PageShell>
  );
}
