"use client";

import { useStartup } from "@/components/screens/startup-provider";
import { useGoScreen } from "@/components/screens/use-go-screen";
import { createContractFields } from "@/lib/mock/startup/data";

/** 올린 계약서 화면(S07·S08)에서 예시 흐름이나 새로 올리기로 가는 동작 */
export function useContractFallbacks() {
  const go = useGoScreen();
  const s = useStartup();
  return {
    /** 예시 계약서의 조건 확인으로 간다. 어느 진단의 계약인지 알 수 없어 연결 없이 시작한다 */
    onShowExample: () => {
      s.startNewContract();
      s.setContractFields(createContractFields());
      s.setContractDraft({ files: [], diagnosisId: null, contractId: null });
      s.setContractStage("review");
      go("contract");
    },
    onUploadNew: () => {
      s.startNewContract();
      go("contract");
    },
  };
}
