/**
 * S06 계약서 개인정보 처리 동의 문구 (SCRUM-145·201, Notion 계약서 기획 R1).
 * 로그인 때 받는 사이트 약관 동의(lib/terms.ts)와 별도다.
 * 사실 근거: specs/contract-analysis/external-ai-privacy.md. 확인되지 않은 값은 "확인 중"으로 적는다.
 * 법률 검토 전 초안이다. 문구를 바꾸면 버전도 바꾸고, 서버(A15)가 허용하는 버전과 맞춘다.
 */

export const CONTRACT_CONSENT_VERSION = "contract-draft-2026-11";

export type ContractConsent = {
  id: "original" | "analysis" | "retention";
  title: string;
  summary: string;
  details: readonly { label: string; text: string }[];
};

export const CONTRACT_CONSENTS: readonly ContractConsent[] = [
  {
    id: "original",
    title: "원본 계약서의 글자를 인식해요",
    summary:
      "개인정보를 가리기 전의 원본을 Microsoft Azure(한국 지역)에서 읽어요. 글자 인식 보관분은 분석 직후 삭제를 요청해요.",
    details: [
      { label: "목적", text: "계약서의 글자 인식" },
      {
        label: "처리하는 정보",
        text: "올린 파일 전체. 계약서에 적힌 임대인·임차인·중개사의 이름, 주민등록번호, 연락처, 주소, 계좌번호가 포함될 수 있어요.",
      },
      { label: "처리하는 곳", text: "Microsoft Azure AI Document Intelligence (한국 지역)" },
      {
        label: "원본 삭제",
        text: "서비스에 올린 원본은 분석이 끝나거나 실패·취소되면 삭제해요.",
      },
      {
        label: "글자 인식 보관분",
        text: "글자 인식 서비스는 입력과 결과를 24시간 보관해요. 분석 직후 삭제 API로 지우도록 요청해요.",
      },
    ],
  },
  {
    id: "analysis",
    title: "개인정보를 가리고 외부 AI로 특약을 분석해요",
    summary:
      "가리기 전 글은 한국 지역에서 개인정보를 찾는 데 쓰고, 가린 글만 AI에 보내요. 가린 글은 국외에서 처리될 수 있어요.",
    details: [
      {
        label: "개인정보 찾기",
        text: "글자 인식 결과(가리기 전)를 Microsoft Azure AI Language(한국 지역)에 보내요. 기본 설정에서는 저장하지 않아요.",
      },
      {
        label: "조항 분석",
        text: "개인정보를 가린 글만 Microsoft Azure OpenAI에 보내요. 가리기에 실패하면 보내지 않고 분석을 멈춰요.",
      },
      {
        label: "국외 처리",
        text: "가린 글은 한국 밖의 Azure 리전에서 처리될 수 있어요. 저장되는 데이터는 한국 지역에 남아요.",
      },
      {
        label: "AI 서비스의 보관",
        text: "부정 사용을 감시하기 위한 저장이 있고, 보관 기간은 확인 중이에요.",
      },
      {
        label: "학습 사용",
        text: "Azure OpenAI는 허락 없이 기반 모델 학습에 쓰지 않아요. 글자 인식·개인정보 찾기 서비스의 학습 사용 여부는 확인 중이에요.",
      },
    ],
  },
  {
    id: "retention",
    title: "검토 결과를 30일 동안 보관해요",
    summary: "추출한 조건과 위험 특약 결과는 계약 생성 후 30일 동안 보관한 뒤 삭제해요.",
    details: [
      { label: "보관하는 정보", text: "추출한 계약 조건, 개인정보를 가린 원문 근거, 위험 특약 결과" },
      { label: "보관 기간", text: "계약 생성일부터 30일. 기간이 지나면 삭제해요." },
      {
        label: "진단 연결",
        text: "진단 결과에서 이어서 올리면 그 진단에 연결해요. 진단이 삭제되거나 만료돼도 계약 결과는 남고 연결만 풀려요.",
      },
    ],
  },
];

export const CONTRACT_CONSENT_REFUSAL =
  "동의하지 않을 수 있어요. 다만 동의하지 않으면 계약서 파일을 올려 검토할 수 없어요. 예시 계약서는 동의 없이 볼 수 있어요.";
