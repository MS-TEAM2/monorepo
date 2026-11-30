/**
 * 약관·개인정보 처리방침 버전과 경로 (스펙 specs/social-login R8).
 * 로그인 직후 동의 단계(A34)에 동의한 버전으로 보내고, 약관 화면(SCRUM-173)이 같은 값을 표시한다.
 * 서버 설정의 현재 약관 버전과 같아야 한다. 다르면 A34 가 422 terms_outdated 를 준다.
 * 확정 전이라 초안 버전이다. 문구를 바꾸면 버전도 함께 바꾼다.
 */
export const TERMS_VERSION = "draft-2026-11";

export const TERMS_HREF = "/terms";
export const PRIVACY_HREF = "/privacy";
