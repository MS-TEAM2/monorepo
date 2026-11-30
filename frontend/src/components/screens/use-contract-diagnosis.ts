"use client";

import { useEffect, useState } from "react";

import { getDiagnosis } from "@/lib/api/diagnoses";
import type { ContractDiagnosisContext } from "@/lib/contract-terms";

/** 계약에 연결한 진단(A11)의 주소·업종·입력 월세 */
export function useContractDiagnosis(diagnosisId: string | null): ContractDiagnosisContext {
  const [loaded, setLoaded] = useState<{ id: string; context: ContractDiagnosisContext } | null>(null);

  useEffect(() => {
    if (!diagnosisId) return;
    let ignore = false;
    getDiagnosis(diagnosisId).then(
      (detail) => {
        if (ignore) return;
        setLoaded({
          id: diagnosisId,
          context: {
            kind: "ready",
            address: detail.address,
            categoryId: detail.category_id,
            monthlyRentKrw: detail.costs.monthly_rent,
            rentVatIncluded: detail.costs.rent_vat_included,
          },
        });
      },
      () => {
        if (!ignore) setLoaded({ id: diagnosisId, context: { kind: "unavailable" } });
      },
    );
    return () => {
      ignore = true;
    };
  }, [diagnosisId]);

  if (!diagnosisId) return { kind: "none" };
  return loaded?.id === diagnosisId ? loaded.context : { kind: "loading" };
}
