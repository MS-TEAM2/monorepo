/**
 * 이용약관·개인정보 처리방침 버전과 본문 (스펙 specs/social-login R8, Jira SCRUM-173).
 * 별도 약관 화면(/terms, /privacy)은 두지 않고, 로그인 직후 동의 창 안에서 본문을 펼쳐 본다(기획서 S14, 11/26·11/30 결정).
 * 동의 단계(A34)에 동의한 버전으로 보낸다. 서버 설정의 현재 약관 버전과 같아야 한다. 다르면 A34 가 422 terms_outdated 를 준다.
 * 확정 전이라 초안 버전이다. 본문을 넣거나 바꾸면 버전도 함께 바꾸고 서버 설정과 맞춘다.
 */
export const TERMS_VERSION = "draft-2026-11";

/**
 * 이용약관 본문. 문단 하나가 배열 항목 하나다.
 * 받은 초안을 그대로 넣는다. 지어내지 않는다. 비어 있으면 동의 창에 "준비 중" 안내가 나온다.
 */
export const TERMS_BODY: readonly string[] = [];

/**
 * 개인정보 처리방침 본문. 문단 하나가 배열 항목 하나다.
 * 받은 초안을 그대로 넣는다. 지어내지 않는다. 비어 있으면 동의 창에 "준비 중" 안내가 나온다.
 */
export const PRIVACY_BODY: readonly string[] = [];

export type PolicyDocument = {
  id: "terms" | "privacy";
  title: string;
  body: readonly string[];
};

/** 동의 창에서 펼쳐 보는 문서. 이 순서대로 보여 준다 */
export const POLICY_DOCUMENTS: readonly PolicyDocument[] = [
  { id: "terms", title: "이용약관", body: TERMS_BODY },
  { id: "privacy", title: "개인정보 처리방침", body: PRIVACY_BODY },
];

export const POLICY_PENDING_COPY = "본문을 준비하고 있어요. 확정되면 이곳에서 볼 수 있어요.";

/** 빈 문단만 있으면 아직 본문을 받지 못한 것으로 본다 */
export function policyParagraphs(body: readonly string[]): string[] {
  return body.map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph.length > 0);
}

/** 동의 창에 보여 줄 버전 문구. 확정 전 버전은 초안으로 표시한다 */
export function termsVersionLabel(version: string = TERMS_VERSION): string {
  return version.startsWith("draft-") ? `버전 ${version} · 법률 확인 전 초안` : `버전 ${version}`;
}
