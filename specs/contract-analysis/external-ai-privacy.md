# 계약서 분석의 외부 AI 개인정보 처리 정보 (SCRUM-200)

계약서 개인정보 처리 동의 문구(S06)에 넣을 사실을 근거와 함께 기록한다. 법률 검토 전 자료이며 동의 문구 자체는 아니다.

- 확인일: 2026-11-27 (SCRUM-200). 임베딩·AI Search 항목과 재확인은 2026-12-02 (SCRUM-262)
- 읽은 기준: Notion 기획서 S06·11번(개인정보·LLM)·14번, `specs/contract-analysis/spec.md` R1·R6·R7
- Azure 조회: `az cognitiveservices account list -g rg-jjcs-prod-krc`, `az cognitiveservices account deployment list -n oai-jjcs` (조회만 함). 2026-12-02에 `az search service list`, `az monitor diagnostic-settings list`(AI Search)도 조회만 함
- 근거를 찾지 못한 값은 **확인 필요**로 남겼다.

## 요약

| 항목 | OCR (Document Intelligence) | 개인정보 탐지 (Language) | 조항 분석 (Azure OpenAI) |
| --- | --- | --- | --- |
| 리소스 | `di-jjcs`, S0 | `lang-jjcs`, F0 | `oai-jjcs`, 배포 `gpt-5.4-mini` (2026-03-17), **GlobalStandard** |
| 업체 | Microsoft (Azure) | Microsoft (Azure) | Microsoft (Azure). OpenAI는 데이터를 받지 않음 [A1] |
| 전송 항목 | **마스킹 전 원본 파일** 전체 | OCR로 읽은 **마스킹 전 글** | **마스킹한 글**과 분석 지시 |
| 처리 위치 | Korea Central [D1] | Korea Central [L1] | **모든 Azure 리전에서 처리될 수 있음.** 저장은 한국 지역 [A2][T1] |
| 이용 목적 | 계약서 글자 인식 | 이름 등 개인정보 위치 찾기(마스킹) | 계약 조건 추출, 위험 특약 위치 찾기 |
| 보유 기간 | 서비스는 24시간 보관. 우리는 분석 직후 삭제 API 호출 [D2] | PII 기능은 기본적으로 저장하지 않음 [L2] | 남용 모니터링 저장 있음. **기간은 문서에 없음, 확인 필요** [A3] |
| 학습 사용 | **문서에 없음, 확인 필요** | **문서에 없음, 확인 필요** | 허락 없이 기반 모델 학습에 쓰지 않음 [A1] |
| 처리 역할 | **문서에 없음, 확인 필요** | **문서에 없음, 확인 필요** | Microsoft DPA가 처리를 규율 [A4]. 수탁자(processor) 표현은 문서에 없음 |

## 서비스별 상세

### 1. OCR — Azure AI Document Intelligence

- **전송 항목:** 사용자가 올린 JPG·PNG·PDF 원본 바이트. 임대인·임차인·중개사의 이름, 주민등록번호, 연락처, 주소, 계좌 등 계약서에 적힌 개인정보가 모두 포함될 수 있다. 근거: `ai/src/ai_core/contract/ocr_azure.py`의 `prebuilt-read:analyze` 호출.
- **처리 위치:** "The incoming data is processed in the same region where the Document Intelligence resource was created." [D1] `di-jjcs`는 koreacentral이다.
- **보유 기간:** "The service stores submitted input data and analyze results for 24 hours after an analysis operation completes." Delete Analyze Result API는 입력과 결과를 영구 삭제한다. [D2] 우리 코드는 `OcrAzureClient.delete()`로 분석 직후 삭제한다(스펙 R7).
- **학습 사용·처리 역할:** 확인한 문서 [D1]에 없다.

### 2. 개인정보 탐지 — Azure AI Language PII detection

- **전송 항목:** OCR 결과 글. 5,120자 단위로 나눠 보내며, 마스킹 **전** 글이다. 근거: `ai/src/ai_core/contract/pii_detect.py`의 `PiiEntityRecognition` 요청.
- **처리 위치:** "Language doesn't store or process customer data outside the region where the customer deploys the service instance." [L1] `lang-jjcs`는 koreacentral이다.
- **보유 기간:** 일반적으로는 최대 48시간 저장할 수 있다. 다만 `LoggingOptOut`이 "true by default for the PII and health feature endpoints"이다. [L2] 우리 코드는 이 값을 따로 지정하지 않으므로 기본값(저장 안 함)을 따른다.
- **학습 사용·처리 역할:** 확인한 문서 [L1]에 없다.

### 3. 조항 분석 — Azure OpenAI (Foundry Models)

- **전송 항목:** 마스킹을 통과한 글만 보낸다. 형식은 `p{쪽}:l{줄}: {글}`이고, 시스템 지시(추출·위험 특약 기준)가 함께 간다. 마스킹에 실패하면 보내지 않는다(R6). 근거: `ai_core/contract/extract.py`의 `build_prompt`와 `risk.py`(SCRUM-138·139). 실제 호출은 `ai_core/contract/llm_azure.py`(SCRUM-217)가 한다. 요청에 `store: false`를 넣어 응답을 평가·증류용으로 저장하지 않는다. 아래 남용 모니터링 보관과는 별개다. 백엔드 분석 작업에는 SCRUM-226 이후 연결돼 있다(`backend/app/contracts/dependencies.py`, 2026-12-02 확인).
- **업체:** "are NOT available to OpenAI or other providers of Models sold by Azure." [A1]
- **처리 위치:** 배포 유형이 GlobalStandard다. 이 유형은 "May be processed in any Azure region." [T1] 저장 데이터는 "remains in the designated Azure geography."(한국) [T1][A2] **즉, 마스킹한 글이 국외에서 처리될 수 있다.**
- **보유 기간:** 남용 모니터링 데이터 저장소는 리소스가 있는 지역(한국)에 있다. [A3] 확인한 문서에는 저장 **기간**이 없다. Modified abuse monitoring을 신청하면 저장하지 않는다. 단, 2026-11-01 이후 공개된 모델에는 이 신청을 없앨 예정이라고 한다. [A3] 우리 배포 모델 버전은 2026-03-17이다.
- **학습 사용:** "are NOT used to train any generative AI foundation models without your permission or instruction." [A1]
- **처리 역할:** "Microsoft Products and Services Data Protection Addendum"이 처리를 규율한다. [A4]

### 4. 법령 검색 — Azure OpenAI 임베딩 + Azure AI Search (SCRUM-262, 2026-12-02)

- **전송 항목:** 마스킹을 통과한 계약서 글을 조항별로 나눠 (a) 임베딩 입력으로 `oai-jjcs`에, (b) 검색어(`search`)와 그 임베딩 벡터로 `as-jjcs`에 보낸다. 근거: `ai_core/contract/law_search.py`(`split_clauses`, `search_laws`)와 `law_search_azure.py`(`AzureEmbeddingClient.embed`, `AzureLawIndex.search`). 색인에는 법령 조문만 있고 계약서 글은 넣지 않는다. 검색 요청 본문에 시맨틱 랭커·쿼리 재작성 설정이 없어 쓰지 않는다. 벡터는 우리가 임베딩 호출로 만들어 보내며 검색 서비스가 만들지 않는다.
- **리소스·위치:** 임베딩은 `oai-jjcs`(Korea Central)의 `text-embedding-3-large` v1, 배포 유형 **Standard**(az 조회). Standard는 해당 Azure 지리 안에서 처리한다. [T1] AI Search `as-jjcs`는 **West US 3**, free 등급(az 조회). 검색어는 미국 서부로 간다.
- **AI Search 처리 위치:** "Foundry IQ stores and processes your data within that geography, but Microsoft might replicate data to other regions within the same geography for high availability." [S1] (문서에서 서비스 이름이 Foundry IQ (Azure AI Search)로 바뀌었다.)
- **AI Search 학습 사용:** "Microsoft doesn't use customer data from Foundry IQ to train or improve any models" [S1]. 시맨틱 랭커 등 우리가 쓰지 않는 기능은 해당 없다.
- **AI Search 보관:** 문서의 리소스 로그 항목에 "Query operations (with query text but no user identity)"가 있다. [S1] 로그 보관 기간은 문서에 없다. `as-jjcs`에는 진단 설정이 하나도 없어(`az monitor diagnostic-settings list` 결과 빈 목록) 우리 쪽에서 내보내는 로그는 없다. 서비스 내부 보관 여부와 기간은 **확인 필요**.
- **임베딩의 남용 모니터링:** 데이터 개인정보 문서는 임베딩을 고객 데이터로 분류한다. [A1] 임베딩 입력이 남용 모니터링 저장 대상인지는 문서에 **명시가 없다**. 모니터링 문서는 "prompts and completions"만 말한다. [A5] 그래서 임베딩 입력도 조항 분석과 같이 남용 모니터링 대상일 수 있다고 보고 문구를 써야 한다.

## 2026-12-02 재확인 (SCRUM-262)

| 항목 | 결과 | 근거 |
| --- | --- | --- |
| Azure OpenAI 남용 모니터링 보관 기간 | 공식 문서에 기간 수치 없음. 확인 필요 유지 (커뮤니티 글의 30일은 공식 근거가 아니라 쓰지 않음) | [A3][A5] |
| 남용 모니터링 저장 위치 | 리소스가 배포된 Azure 지리. 사람 검토는 자동 탐지에 걸렸거나 남용 패턴일 때만 | [A3][A5] |
| Modified Abuse Monitoring | 2026-11-01 이후 공개 모델부터 없어질 예정이며 적용일은 "to be announced"라 신청 경로를 기대할 수 없다. 최소 30일 전 공지 | [A5] |
| Document Intelligence 학습 사용·처리 역할 | 서비스 문서와 Product Terms에 이 서비스를 지목한 문구 없음. DPA에 일반 조항만 있음(아래 "DPA·Product Terms 원문"). 확인 필요 유지 | [D1][P1][P2] |
| Language(PII) 학습 사용·처리 역할 | 위와 같음. 서비스 문서에 없고 DPA의 일반 조항만 있음. 확인 필요 유지 | [L1][P1][P2] |
| Language(PII) 보관 | "temporarily stored ... up to 48 hours"가 일반 규정이고 PII 엔드포인트는 LoggingOptOut 기본 true. 우리는 이 값을 지정하지 않는다 | [L2] |
| AI Search 학습 사용 | 사용하지 않는다고 문서에 있음 | [S1] |
| AI Search 질의 보관 | 투명성 노트 전체(원문)에도 질의 저장·로그·캐시나 보관 기간 문장이 없음. 보안 문서는 리소스 로그에 질의문이 남을 수 있다고만 함. 확인 필요 유지 | [S1][S2] |

참고: 확인한 페이지 메타데이터 날짜가 서로 맞지 않는 곳이 있다(예: 데이터 개인정보 문서의 변경 이력 2026-11-17 항목이 페이지 갱신일 2026-06-05보다 늦다). 값이 바뀔 수 있어 확인일과 함께 쓴다.

### DPA·Product Terms 원문 (2026-12-02)

- **DPA(2026-11-01판) 처리 역할:** "Customer is the controller of Personal Data and Microsoft is the processor of such data" (예외: 고객이 처리자인 경우, 제품별 조항이 다르게 정한 경우). [P1] 제품 전체에 대한 일반 조항이라 Document Intelligence·Language를 지목하지는 않는다. DPA 본문에 두 서비스 이름은 없다.
- **DPA 2차 이용 제한:** 서비스를 제공할 때 "market research aimed at creating new functionalities, services, or products"에 고객 데이터를 쓰지 않는다고 한다(고객의 문서화된 지시가 있으면 예외). 사업 운영 목적 처리는 "without accessing or analyzing the content"로 한정되고 목적은 청구, 보상, 내부 보고, 재무 보고뿐이다. [P1] 모델 학습이라는 단어는 없어서 학습 금지의 직접 근거로 쓰지 않고 참고로만 둔다.
- **Product Terms 학습 조항:** "Microsoft Generative AI Services will not use Customer Data to train any generative AI foundation model" 은 생성형 AI 서비스에 한정된다. [P2] Document Intelligence와 Language가 여기에 해당하는지는 용어 정의를 읽지 못해 판단하지 않는다.
- **결론:** 두 서비스의 학습 사용 여부는 공개 문서에서 직접 확인하지 못했다. 화면 문구의 "확인 중"을 유지한다. 처리 역할도 서비스를 지목한 근거가 없어 화면에 "수탁자"라고 쓰지 않는다.

## 화면 문구와 다른 점 (`contract-draft-2026-12`, SCRUM-262)

아래 "표현 보완"·"갱신 가능" 두 행은 SCRUM-300에서 `contract-draft-2026-12-04`로 반영했다.

화면 문구는 `frontend/src/lib/contract-consent.ts`.

| 화면 문구 | 실제 확인 | 판정 |
| --- | --- | --- |
| 법령 검색: 가린 글을 조항별로 나눠 임베딩(한국 지역)과 AI Search(미국 서부)에 보낸다 | 코드·az 조회와 일치 | 일치 |
| 개인정보 찾기: Language(한국 지역), 기본 설정에서 저장하지 않음 | [L1][L2]와 일치 | 일치 |
| 조항 분석: 가린 글만 전송, 가리기 실패 시 중단 | 코드와 일치 | 일치 |
| 국외 처리: 법령 검색에 보내는 가린 글은 미국에서 처리 | AI Search만 미국. 임베딩은 한국 지역이라 "임베딩은 한국 지역, 검색어는 미국"이 더 정확하다. 문구가 틀린 것은 아니고 범위가 넓다 | 표현 보완 → 반영(SCRUM-300, [T1]·az 조회 2026-12-02) |
| AI 서비스의 보관: 법령 검색 글의 보관 조건 확인 중 | 문서에 기간이 없어 여전히 확인 중이 맞다. 우리 쪽 로그 내보내기는 없음 | 일치(확인 중 유지) |
| 학습 사용: 법령 검색 서비스의 학습 사용 여부 확인 중 | AI Search는 학습에 쓰지 않는다고 문서에 있다. 임베딩(Azure OpenAI)은 이미 "허락 없이 기반 모델 학습에 쓰지 않음"에 포함. 문구는 안전한 쪽이지만 "확인 중"을 줄일 수 있다 | 갱신 가능 → 반영(SCRUM-300, [S1] 2026-12-02) |
| 남용 모니터링 보관 기간 확인 중 | 여전히 공식 수치 없음 | 일치(확인 중 유지) |
| 글자 인식·개인정보 찾기 학습 사용 확인 중 | 여전히 문서에 없음 | 일치(확인 중 유지) |

사실과 어긋나는 문구는 찾지 못했다. 표현을 보완할 수 있는 두 곳(국외 처리, 법령 검색 학습 사용)은 동의 버전을 올려야 하는 변경이라 FE 문구 수정 티켓으로 제안한다. 새 수치·사실이 늘어난 것이 아니라 "확인 중"을 줄이는 변경이므로, 나머지 확인 필요 항목이 풀릴 때 함께 묶는 편이 버전을 덜 올린다.

## 동의 문구·결정에 넘길 사항

1. **국외 처리:** GlobalStandard를 유지하면 동의 문구에 "마스킹한 글이 국외 Azure 리전에서 처리될 수 있음"을 적어야 한다. 국외 처리를 피하려면 배포를 Standard(한국)나 DataZone으로 바꿔야 한다. 배포 변경은 AX 담당 승인 대상이다.
2. **원본의 외부 전송:** OCR과 개인정보 탐지는 마스킹 전 원본과 글을 받는다. 처리 위치는 한국이다. 기획서 11번이 요구하는 대로 동의 화면에 밝힌다.
3. **남용 모니터링 보관 기간:** 2026-12-02에 다시 봤지만 공식 수치가 없다. Modified abuse monitoring은 2026-11-01 이후 공개 모델에서 없어질 예정이라 신청에 기대지 않는다. Microsoft 지원이나 계약 문서로 확인한다.
4. **Document Intelligence·Language의 학습 사용과 처리 역할:** 서비스 문서에는 없다. Microsoft Product Terms의 DPA 원문으로 확인한다.
5. **제3자 개인정보 처리 근거**(계약서 속 임대인 등): 이 문서 범위 밖이다. 법률 검토 항목으로 남는다.

## 근거

- [A1]–[A4] Azure OpenAI 데이터·개인정보·보안: https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/openai/data-privacy (페이지 갱신일 2026-06-05)
- [T1] 배포 유형: https://learn.microsoft.com/en-us/azure/ai-foundry/foundry-models/concepts/deployment-types (2026-08-12)
- [D1][D2] Document Intelligence 데이터·개인정보·보안: https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/document-intelligence/data-privacy-security (2026-10-19)
- [L1][L2] Language 데이터·개인정보: https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/language-service/data-privacy (2026-08-17)
- 리소스 지역·SKU·배포 유형: 2026-11-27 `az` 조회 결과
- [A5] 남용 모니터링: https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/abuse-monitoring (갱신일 2026-06-05, 2026-12-02 확인)
- [P1] Microsoft Products and Services DPA, 2026-11-01판(영문 .docx, 2026-12-02 내려받아 본문 검색): https://www.microsoft.com/licensing/docs/view/Microsoft-Products-and-Services-Data-Protection-Addendum-DPA
- [P2] Product Terms 온라인 서비스(2026-12-02 확인, 페이지에 시행일 표시 없음): https://www.microsoft.com/licensing/terms/product/ForOnlineServices/all
- [S1] AI Search 데이터·개인정보·내장 보호: https://learn.microsoft.com/en-us/azure/search/search-security-built-in (갱신일 2026-11-17, 2026-12-02 확인). 
- [S2] AI Search 투명성 노트(2026-11-24 갱신, 2026-12-02 전체 원문 확인): https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/search/transparency-note. 질의 처리는 쿼리 재작성 SLM과 시맨틱 랭커 항목에만 나오는데 우리는 쓰지 않는다. 테스트용 고객 데이터·질의 사용은 "performed with customer permission"이라고만 되어 있다
- 임베딩 배포·AI Search 위치·진단 설정: 2026-12-02 `az` 조회 결과
