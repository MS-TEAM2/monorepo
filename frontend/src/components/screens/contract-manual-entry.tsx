"use client";

import { useState } from "react";

import { useRequireLogin } from "@/components/auth/login-required";
import { SampleDataNotice } from "@/components/feedback/sample-data";
import { notify } from "@/components/feedback/toast";
import { CONTRACT_ACTION_CLASS } from "@/components/screens/contract-frame";
import { ContractTermsForm, type ContractFieldsUpdate } from "@/components/screens/contract-terms-form";
import { createManualContract } from "@/lib/api/contracts";
import { isMockMode } from "@/lib/api/mock";
import { buildManualRequest, manualFailure, type ManualFailure } from "@/lib/contract-manual";
import { emptyContractFields } from "@/lib/contract-terms";
import { getSessionStatus } from "@/lib/session";
import { haptic } from "@/lib/native";
import { contractReviewHref } from "@/lib/routes";
import type { ContractField } from "@/lib/mock/startup/types";

const MANUAL_FEATURE = "계약서 직접 입력";

/**
 * S06 계약서 없이 직접 입력 (FE-01, A41). 입력한 조건으로 확인을 마친 계약을 만들고
 * 그 계약의 조건 확인(S07)으로 보낸다. 거기서 고치거나 반영 결과(S08)로 간다.
 * 계약서를 분석하지 않아 위험 특약은 만들어지지 않는다.
 */
export function ContractManualEntry({
  diagnosisId,
  onBack,
}: {
  /** 진단 결과에서 왔고 연결할 수 있는 진단. 없으면 연결 없이 만든다 */
  diagnosisId: string | null;
  onBack: () => void;
}) {
  const [fields, setFields] = useState<ContractField[]>(emptyContractFields);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<ManualFailure | null>(null);
  /** 진단을 찾을 수 없다고 한 뒤에는 연결 없이 저장한다 */
  const [unlinked, setUnlinked] = useState(false);
  const { openLogin, navigate } = useRequireLogin();
  const linkId = unlinked ? null : diagnosisId;

  const save = async (confirmed: ContractField[]) => {
    // 정적 HTML 은 로그아웃 상태로 그려지므로 누른 순간의 저장소를 읽는다
    if (getSessionStatus() !== "logged_in") {
      openLogin(undefined, MANUAL_FEATURE);
      return;
    }
    const request = buildManualRequest(confirmed, linkId);
    if (request.body === null) {
      setFailure({ kind: "message", title: "입력값을 확인해 주세요", description: request.error });
      return;
    }
    setFields(confirmed);
    setSaving(true);
    setFailure(null);
    try {
      const created = await createManualContract(request.body);
      haptic("success");
      notify.success("계약 조건을 저장했어요", { description: "조건을 확인하고 손익 반영 결과를 볼 수 있어요." });
      navigate(contractReviewHref(created.id));
    } catch (error) {
      const next = manualFailure(error, { linked: linkId !== null });
      setFailure(next);
      haptic("error");
      notify.error(next.title, { description: next.description });
    } finally {
      setSaving(false);
    }
  };

  const change = (update: ContractFieldsUpdate) => {
    setFields(update);
    setFailure(null);
  };

  return (
    <div className="space-y-5">
      {isMockMode() && <SampleDataNotice>예시 응답으로 저장해요. 실제 계약으로 남지 않아요.</SampleDataNotice>}
      <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-600">
        계약서를 올리지 않고 조건만 직접 입력해요. 계약서를 분석하지 않아 <b>위험 특약은 찾아 드리지 않아요.</b>{" "}
        {linkId ? "입력한 조건은 선택한 진단에 연결돼요." : "진단과 연결하지 않고 저장해요."}
      </p>
      <ContractTermsForm
        manual
        fields={fields}
        onChange={change}
        error={
          failure ? (
            <>
              <strong className="block">{failure.title}</strong>
              {failure.description}
              {failure.kind === "diagnosis_not_found" && (
                <button
                  type="button"
                  onClick={() => {
                    setUnlinked(true);
                    setFailure(null);
                  }}
                  className={`${CONTRACT_ACTION_CLASS} mt-3`}
                >
                  연결 없이 저장하기
                </button>
              )}
            </>
          ) : null
        }
        submitLabel="입력한 조건 저장하기"
        submitting={saving}
        onSubmit={(confirmed) => void save(confirmed)}
        confirmSave={{ resaving: false }}
        backLabel="이전"
        onBack={onBack}
      />
    </div>
  );
}
