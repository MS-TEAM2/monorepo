# 계약서 처리 리전과 정리 Job 확인 (SCRUM-263)

화면 문구(`frontend/src/lib/contract-consent.ts`)의 처리 위치와 보관·삭제 시점을 Azure 조회 결과와 대조한다. 법률 검토 전 자료다.

- 확인일: 2026-12-02. 코드 기준: `main` `a493b71`
- Azure 조회(조회만 함): `az resource list -g rg-jjcs-prod-krc`, `az containerapp show`(`ca-jjcs-api`), `az containerapp job show`·`execution list`(`job-jjcs-cleanup`), Log Analytics `log-jjcs`의 콘솔 로그
- 하지 않은 것: 모델 배포 유형의 재조회(`external-ai-privacy.md` SCRUM-200·262 기록을 따른다), Job 설정 변경, Job 추가 실행

## 리소스 리전

| 리소스 | 리전 | 화면 문구 | 판단 |
| --- | --- | --- | --- |
| `ca-jjcs-api`, `cae-jjcs`, `as-jjcs` | West US 3 | 서비스 서버(미국 서부) | 일치 |
| `psql-jjcs` | Canada Central | 데이터베이스(캐나다 중부) | 일치 |
| `stjjcscontract` | Korea Central | 임시 저장소(한국 지역) | 일치 |
| `di-jjcs` | Korea Central | Document Intelligence(한국 지역) | 일치 |
| `lang-jjcs` | Korea Central | Azure AI Language(한국 지역) | 일치 |
| `oai-jjcs` | Korea Central | 임베딩(한국 지역), 저장은 한국, 처리는 한국 밖일 수 있음 | 리소스 리전은 일치. 배포 유형 GlobalStandard는 `external-ai-privacy.md` 참고 |

- 문구와 다른 리전은 없다. 알릴 불일치는 없다.
- `ca-jjcs-api`의 환경 변수에 `CONTRACT_CONSENT_VERSIONS`는 없다. 서버가 허용하는 동의 버전은 코드 기본값을 쓴다.

## 정리 Job `job-jjcs-cleanup`

- 리전 West US 3, cron `0 17 * * *`(매일 02:00 KST)
- 이미지 `ghcr.io/ms-team2/monorepo/backend:8db5befb…`, 환경 변수 `DATABASE_URL`, `BLOB_ACCOUNT_URL`, `AZURE_CLIENT_ID`, `AZURE_DOCINTEL_ENDPOINT`가 있다.
- 실행 이력(2026-12-02, 둘 다 `Succeeded`)

| 실행 | 시작(UTC) | 코드 | 결과의 `failed` |
| --- | --- | --- | --- |
| `job-jjcs-cleanup-gv3ajc9` | 02:35 | 이전 이미지(OCR 정리 단계 없음) | 빈 목록 |
| `job-jjcs-cleanup-g5ow66n` | 03:42 | 현재 이미지(`ocr_leftovers_*`, `contracts_failed_stuck` 포함) | 빈 목록 |

- 현재 이미지의 실행 결과: 지울 대상이 거의 없어 대부분의 개수가 0이었다(`login_attempts_deleted` 2). OCR 보관분을 실제로 지우는 경로는 대상이 없어 이번에 시험되지 않았다.

## 만료 계약이 실제로 지워지는 시점

- 계약은 생성 후 30일에 `expires_at`이 된다(`CONTRACT_DAYS`). 이때부터 목록·조회에서 보이지 않는다.
- 실제 삭제는 정리 Job의 `expire_contracts`가 `expires_at <= 실행 시각`인 계약을 지울 때다. Job은 하루 한 번(02:00 KST)이라 **만료 뒤 최대 약 24시간 안에** 지워진다. 그 Job 실행이 실패하면 다음 실행(하루 뒤)에서 지운다.
- 화면의 "실제로 지워지는 시점은 확인 중이에요"는 이 기록으로 "만료 후 다음 정리 작업(매일 새벽 2시)에 삭제"로 바꿀 수 있다. 문구를 바꾸면 동의 버전과 서버 허용 버전(A15)을 함께 바꾼다. 문구 변경은 이 티켓 범위가 아니다.

## 실행 주기

- **매일 02:00 KST(`0 17 * * *`)로 확정했다**(2026-12-02, 문병훈). 운영 Job의 현재 설정과 `infra/README.md` 5-2가 같다.
- Notion "Azure 리소스"의 10분 주기는 현재 정리 로직(만료·보관분 삭제는 일 단위, 멈춘 분석 판정은 10분 경과)에 필요하지 않고, 실행 횟수와 DB 접속만 늘어난다. 수집 Job(03:00)과도 겹치지 않는다.
- Notion 쪽 기록은 아직 고치지 못했다. 기준 페이지가 이 계정으로 열리지 않았다(2026-12-02, 404). 접근 권한을 받은 뒤 "매일 02:00 KST"로 맞춘다.
