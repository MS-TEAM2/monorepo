"use client";

import { CircleCheck, Hourglass } from "lucide-react";

import { PROVIDER_LABEL, type DeletionOutcome, type Me } from "@/lib/api/users";

/** 구글·카카오 연결 해제 방법 (스펙 R9). 공급자 토큰을 저장하지 않아 우리가 대신 해제하지 않는다 */
export const UNLINK_GUIDE: readonly { provider: string; steps: string }[] = [
  { provider: "구글", steps: "Google 계정 관리 → 보안 → 서드파티 앱 및 서비스에서 전지적창업시점 연결을 삭제해요." },
  { provider: "카카오", steps: "카카오계정 관리 → 연결된 서비스 관리에서 전지적창업시점 연결을 끊어요." },
];

export function UnlinkGuide() {
  return (
    <div className="space-y-1 rounded-2xl border border-border bg-secondary p-4 text-sm">
      <p className="font-bold text-foreground">구글·카카오 연결 해제</p>
      <p className="text-ink-500">탈퇴해도 구글·카카오 쪽 연결은 남아요. 아래에서 직접 해제할 수 있어요.</p>
      <ul className="list-disc pl-4 text-foreground space-y-0.5">
        {UNLINK_GUIDE.map((item) => (
          <li key={item.provider}>
            <strong>{item.provider}</strong>: {item.steps}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 탈퇴 결과. 204 완료, 202 처리 중 (API 명세서 A30) */
export function WithdrawResult({ outcome }: { outcome: DeletionOutcome }) {
  const done = outcome === "done";
  const Icon = done ? CircleCheck : Hourglass;
  return (
    <div className="space-y-3">
      <div role="status" className="flex gap-2 rounded-2xl border border-border bg-secondary p-4">
        <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="text-sm font-bold text-foreground">{done ? "탈퇴했어요" : "탈퇴 처리 중"}</p>
          <p className="text-sm text-ink-500">
            {done
              ? "모든 로그인이 끝났고 계정과 자료를 삭제했어요."
              : "모든 로그인이 끝났어요. 남은 자료는 자동으로 이어서 지워요. 처리가 끝나기 전에는 다시 가입할 수 없어요."}
          </p>
        </div>
      </div>
      <UnlinkGuide />
    </div>
  );
}

/** 로그인 수단 표시 (A28). 좁은 폭에서 문장 중간이 끊기지 않게 로그인 수단과 가입일을 두 줄로 나눈다 */
export function SignedInAs({ me }: { me: Me }) {
  const joined = me.created_at ? me.created_at.slice(0, 10) : null;
  return (
    <div className="space-y-0.5">
      <p className="text-sm whitespace-nowrap text-foreground">
        <strong>{PROVIDER_LABEL[me.provider]}</strong>로 로그인했어요
      </p>
      {joined && <p className="text-xs whitespace-nowrap text-ink-500 tabular-nums">가입일 {joined}</p>}
    </div>
  );
}
