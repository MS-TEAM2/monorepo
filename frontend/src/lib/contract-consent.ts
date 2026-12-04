/**
 * S06 계약서 개인정보 처리 동의 문구 (SCRUM-145·201, Notion 계약서 기획 R1).
 * 로그인 때 받는 사이트 약관 동의(lib/terms.ts)와 별도다.
 * 사실 근거: specs/contract-privacy-consent/spec.md의 "문구의 사실 근거". 확인되지 않은 값은 "확인 중"으로 적는다.
 * 법률 검토 전 초안이다. 문구를 바꾸면 버전도 바꾸고, 서버(A15)가 허용하는 버전과 맞춘다.
 */

export const CONTRACT_CONSENT_VERSION = "contract-draft-2026-12-04";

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
      "개인정보를 가리기 전의 원본을 Microsoft Azure에서 처리해요. 서비스 서버는 미국, 임시 저장과 글자 인식은 한국 지역이에요. 글자 인식 보관분은 분석 직후 삭제를 요청해요.",
    details: [
      { label: "목적", text: "계약서의 글자 인식" },
      {
        label: "처리하는 정보",
        text: "올린 파일 전체. 계약서에 적힌 임대인·임차인·중개사의 이름, 주민등록번호, 연락처, 주소, 계좌번호가 포함될 수 있어요.",
      },
      {
        label: "처리하는 곳",
        text: "올린 파일은 Microsoft Azure의 서비스 서버(미국 서부)를 거쳐 임시 저장소(한국 지역)에 두고, Microsoft Azure AI Document Intelligence(한국 지역)로 읽어요.",
      },
      {
        label: "원본 삭제",
        text: "서비스에 올린 원본은 분석이 끝나거나 실패·취소되면 삭제해요. 삭제에 실패하거나 서버가 중간에 멈추면 바로 지워지지 않을 수 있어요. 이때는 생성 후 1일이 지난 원본을 지우는 저장소 규칙이 적용되고, 정확한 삭제 시각은 보장되지 않아요.",
      },
      {
        label: "글자 인식 보관분",
        text: "글자 인식 서비스는 입력과 결과를 분석이 끝난 때부터 24시간 보관한 뒤 자동으로 삭제해요. 분석 직후 삭제 API로 지우도록 요청하고, 요청하지 못하거나 실패하면 자동 삭제에 맡겨져요. 실패했거나 끝나지 않은 분석의 보관 기준은 확인 중이에요.",
      },
    ],
  },
  {
    id: "analysis",
    title: "개인정보를 가리고 외부 AI로 특약을 분석해요",
    summary:
      "가리기 전 글은 개인정보를 찾는 데 쓰고, 외부 AI와 법령 검색에는 가린 글만 보내요. 서비스 서버와 법령 검색은 미국에 있고, 가린 글은 한국 밖에서 처리될 수 있어요.",
    details: [
      { label: "목적", text: "개인정보 가리기, 계약 조건 추출, 위험 특약과 관련 법령 확인" },
      { label: "처리하는 정보", text: "글자 인식 결과(가리기 전)와 개인정보를 가린 계약서 글" },
      {
        label: "개인정보 찾기",
        text: "서비스 서버(미국 서부)에서 글자 인식 결과(가리기 전)를 Microsoft Azure AI Language(한국 지역)에 보내 개인정보를 찾아 가려요. Azure AI Language는 기본 설정에서 받은 글을 저장하지 않아요.",
      },
      {
        label: "조항 분석",
        text: "개인정보를 가린 글만 Microsoft Azure OpenAI에 보내요. 가리기에 실패하면 보내지 않고 분석을 멈춰요.",
      },
      {
        label: "법령 검색",
        text: "가린 계약서 글을 조항별로 나눠 Microsoft Azure OpenAI의 임베딩(한국 지역)과 Azure AI Search(미국 서부)에 보내 관련 법령을 찾아요.",
      },
      {
        label: "국외 처리",
        text: "서비스 서버가 미국 서부에 있어 가리기 전의 원본과 글도 한국 밖에서 처리돼요. 조항 분석에 보내는 가린 글은 한국 밖의 Azure 리전에서 처리될 수 있어요. 법령 검색은 임베딩은 한국 지역(Standard 배포)에서, 검색어는 미국 서부(Azure AI Search)에서 처리돼요. Azure OpenAI에 저장되는 데이터는 한국 지역에 남아요.",
      },
      {
        label: "AI 서비스의 보관",
        text: "Azure OpenAI에는 부정 사용을 감시하기 위한 저장이 있고, 보관 기간은 확인 중이에요. 법령 검색(Azure AI Search)에 보낸 글의 보관 조건도 확인 중이에요.",
      },
      {
        label: "학습 사용",
        text: "Azure OpenAI는 허락 없이 기반 모델 학습에 쓰지 않아요. Azure AI Search는 고객 데이터를 모델 학습에 쓰지 않는다고 Microsoft 문서에 있어요. 글자 인식·개인정보 찾기 서비스의 학습 사용 여부는 확인 중이에요.",
      },
    ],
  },
  {
    id: "retention",
    title: "검토 결과는 따로 30일 동안 보관해요",
    summary:
      "원본·글자 인식 보관분과 달리, 추출한 조건과 위험 특약 결과는 계약 생성 후 30일 동안 캐나다의 데이터베이스에 보관해요.",
    details: [
      { label: "목적", text: "검토 결과 다시 보기와 진단 비교" },
      { label: "보관하는 정보", text: "추출한 계약 조건, 개인정보를 가린 원문 근거, 위험 특약과 법령 확인 결과" },
      { label: "보관하는 곳", text: "Microsoft Azure 데이터베이스 (캐나다 중부)" },
      {
        label: "보관 기간",
        text: "계약 생성일부터 30일이에요. 지나면 볼 수 없고 삭제 대상이 돼요. 실제로 지워지는 시점은 확인 중이에요. 그 전에도 계약 화면에서 삭제를 요청할 수 있고, 요청하면 바로 볼 수 없어요.",
      },
      {
        label: "진단 연결",
        text: "진단 결과에서 이어서 올리면 그 진단에 연결해요. 진단이 삭제되거나 만료돼도 계약 결과는 남고 연결만 풀려요.",
      },
    ],
  },
];

export const CONTRACT_CONSENT_REFUSAL =
  "동의하지 않을 수 있어요. 다만 동의하지 않으면 계약서 파일을 올려 검토할 수 없어요. 예시 계약서는 동의 없이 볼 수 있어요.";
