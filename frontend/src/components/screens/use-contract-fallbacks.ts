"use client";

import { useRequireLogin } from "@/components/auth/login-required";
import { useStartup } from "@/components/screens/startup-provider";
import { useGoScreen } from "@/components/screens/use-go-screen";
import { appliedFromFields } from "@/lib/contract-terms";
import { createContractFields } from "@/lib/mock/startup/data";
import { contractHref } from "@/lib/routes";

/** 올린 계약서 화면(S07·S08)에서 예시 흐름이나 새로 올리기로 가는 동작 */
export function useContractFallbacks() {
  const go = useGoScreen();
  const { navigate } = useRequireLogin();
  const s = useStartup();
  return {
    /** 예시 계약서의 결과 미리보기로 간다(SCRUM-372). 어느 진단의 계약인지 알 수 없어 연결 없이 시작한다 */
    onShowExample: () => {
      s.startNewContract();
      const fields = createContractFields();
      s.setContractFields(fields);
      s.setContractDraft({ files: [], diagnosisId: null, contractId: null });
      s.setAppliedContract(appliedFromFields(fields));
      s.setContractStage("result");
      go("contract");
    },
    onUploadNew: () => {
      s.startNewContract();
      go("contract");
    },
    /** 연결할 진단이 없으면 진단 입력(S04)으로 간다. 진단을 마쳐도 계약에 자동으로 연결하지 않는다 */
    onStartDiagnosis: () => go("diagnose"),
    /** 분석에 실패한 계약을 다시 올리러 간다. 연결한 진단은 유지한다 */
    onReupload: (diagnosisId: string | null) => {
      s.startNewContract();
      navigate(contractHref(diagnosisId));
    },
  };
}
