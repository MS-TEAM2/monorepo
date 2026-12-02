# 계약서 OCR 데이터의 보유·삭제 조건 (SCRUM-199)

계약서 개인정보 처리 안내(S06, SCRUM-201)에 넣을 사실을 근거와 함께 기록한다. 법률 검토 전 자료이며 동의 문구 자체는 아니다. 외부 AI 처리 정보는 `../contract-analysis/external-ai-privacy.md`(SCRUM-200)를 따른다.

- 확인일: 2026-12-01. 코드 기준: `main` `4a929f1`
- 읽은 기준: Notion 기획서 S06·8번·11번·12번. 티켓에 걸린 S06 행 주소는 접근 권한이 없어(404) 읽지 못했다.
- Azure 조회(조회만 함): `az cognitiveservices account show`(`di-jjcs`), `az storage account blob-service-properties show`·`management-policy show`(`stjjcscontract`)
- 하지 않은 것: 실제 Azure OCR 호출 시험, 컨테이너 강제 종료 시험, 배포된 API의 설정 확인, DB를 쓰는 백엔드 시험. 취소·삭제의 통합 시험은 SCRUM-144 범위다.

## 요약

| 항목 | 확인 결과 |
| --- | --- |
| 업체·서비스 | Microsoft Azure AI Document Intelligence, `prebuilt-read` (API 2024-11-30) |
| 리소스·처리 위치 | `di-jjcs`(FormRecognizer, S0), Korea Central. 입력과 결과의 임시 저장도 같은 지역 [D1] |
| 전송 항목 | 마스킹 전 원본 파일 전체 |
| 서비스의 보관 | 분석 작업이 **완료된 뒤** 24시간 보관하고 자동 삭제 [D1] |
| 우리의 조기 삭제 | 파일마다 결과를 받은 직후 Delete Analyze Result 호출 [D2] |
| 실패·취소 | 결과 ID를 받은 파일은 삭제를 시도한다. 예외는 아래 "남는 경우" |
| 학습 사용·처리 역할 | [D1]에 없음. **확인 필요** |

## 24시간의 기준 시점

- 원문: "The service stores submitted input data and analyze results for 24 hours after an analysis operation completes. Document Intelligence automatically deletes both after this retention period." [D1]
- 기준은 업로드나 분석 요청 시각이 아니라 **분석 작업의 완료 시각**이다. 대상은 입력 파일과 분석 결과 둘 다다.
- **확인 필요:** 실패로 끝났거나 끝나지 않은 분석에도 같은 기준이 적용되는지는 [D1]에 없다.
- 삭제 API: [D1]은 "permanently deletes the submitted input data and analyze result"라고 설명한다. REST 참조 [D2]의 설명은 "Mark the result of document analysis for deletion"이고 성공 응답은 204다. 호출 뒤 실제 파기까지 걸리는 시간은 두 문서에 없다. 그래서 화면 문구는 "삭제를 요청해요"가 문서 범위에 맞다.

## 상황별 삭제 동작

삭제는 `ai/src/ai_core/contract/ocr.py`의 `run_ocr`가 맡는다. 한 번에 10초 제한으로 처음을 포함해 3번 시도한다. 성공하면 백엔드가 `ocr_result_id`를 비우고 `ocr_deleted_at`을 남긴다.

| 상황 | OCR 보관분 | 근거 (시험) |
| --- | --- | --- |
| 인식 성공 | 마스킹 전에 바로 삭제 | `test_success_returns_text_and_deletes` |
| 분석 실패, 읽은 글 없음, 결과 형식 오류 | 삭제 | `test_recognition_failure_raises_code_and_deletes`, `test_invalid_result_is_deleted` |
| 대기 시간 초과(파일당 120초) | 삭제. 분석 중이면 409라 끝나기를 최대 8초 기다렸다 다시 삭제하고, 안 끝나면 그 시도는 실패 | `test_time_limit_ends_a_hanging_wait_and_deletes`, `test_delete_while_running_*` |
| 결과를 기다리거나 요청을 보내는 중 작업 취소 | 취소돼도 삭제를 끝까지 실행 | `test_cancel_while_waiting_deletes_and_stays_cancelled`, `test_cancel_during_start_waits_for_the_id_then_deletes`, `test_repeated_cancel_does_not_interrupt_deletion` |
| 삭제 3번 모두 실패 | 남음. 계약은 `failed`가 되고 `ocr_result_id`가 DB에 남는다 | `test_delete_that_keeps_failing_returns_result_marked_not_deleted`, `contracts/service.py`의 `_finish` |
| 마스킹·조항 분석 실패 | 이 단계 전에 이미 삭제를 시도함 | `predict.py`의 `analyze_contract` |

시험 결과(2026-12-01): `test_contract_ocr.py`, `test_contract_ocr_run.py`, `test_contract_ocr_azure.py`, `test_analyzer.py`에서 94개 통과, 1개 건너뜀. 건너뛴 것은 실제 Azure를 호출하는 `test_live_read_then_delete_and_result_is_gone`이다. 나머지는 가짜 클라이언트나 가짜 응답을 쓰므로 실제 서비스에서의 삭제를 증명하지 않는다.

### 남는 경우

우리 삭제가 실행되지 않거나 성공하지 못하면 서비스의 24시간 자동 삭제에 맡겨진다.

1. **분석 요청의 응답을 받지 못함:** 연결 오류·5xx·시간 초과면 결과 ID가 없어 지울 수 없다. 서비스가 파일을 받았는지도 알 수 없다.
2. **삭제 3번 모두 실패:** 정리 작업이 DB의 결과 ID로 다시 지운다(SCRUM-144). 정리 Job에 `AZURE_DOCINTEL_ENDPOINT`가 없으면 이 단계를 건너뛰고 서비스의 24시간 자동 삭제에 맡긴다.
3. **컨테이너 종료:** 정상 종료면 `ContractAnalyzer.close()`가 작업을 취소하고 `run_ocr`가 삭제를 시도한다. 종료 유예 시간 안에 끝나는지는 확인하지 않았다. 강제 종료면 삭제가 실행되지 않는다.

## 우리 원본(Blob)의 삭제

OCR 서비스 보관분과 별개로, 업로드한 원본은 `stjjcscontract`(Korea Central)의 `temp-originals` 컨테이너에 잠시 저장한다.

| 상황 | 동작 |
| --- | --- |
| 분석 성공·실패, 단계 사이에서 확인한 취소 | `run_analysis`가 삭제하고, 남아 있지 않은지 확인 (`_delete_originals`, `TempFileStore.delete`) |
| 업로드 도중 실패 | 올린 원본을 삭제 (`_abandon_upload`) |
| 컨테이너 종료로 작업이 취소됨, 삭제 실패 | 그 자리에서는 지우지 않거나 못 지운다. 10분 뒤 실패 처리되고 정리 작업(SCRUM-144)이 다음 실행에서 지운다(하루 1회라 최대 하루 남을 수 있음). 수명주기 규칙은 보조 |
| 보조 삭제 | 수명주기 규칙 `delete-temp-originals-after-1-day`(사용 중): `temp-originals/`의 블록 Blob을 생성 후 1일이 지나면 삭제 |

- soft delete(Blob·컨테이너), 버전 관리, 변경 피드는 꺼져 있다.
- 수명주기 규칙은 주기적으로 실행되며 실행 시각이 보장되지 않는다 [S1]. "24시간 안에 삭제"로 안내하면 안 된다.

## 확인 중 발견한 문제 (코드로 확인, 재현 시험은 하지 않음)

이 티켓에서는 고치지 않는다. 담당과 티켓을 정해야 한다.

1. **삭제 요청 뒤에도 OCR을 시작할 수 있다.** 내 데이터 삭제·탈퇴는 계약을 `canceling`으로 바꾸지만 실행 중인 작업을 취소하지 않는다. 작업은 마스킹 단계 전까지(`on_step`) 상태를 확인하지 않고, OCR 반복문과 대기 중인 작업의 시작에는 확인이 없다. 아직 시작하지 않은 파일의 원본이 요청 뒤에 OCR로 전송될 수 있다.
2. **그때 결과 ID가 DB에 남지 않을 수 있다.** `purge_user_data`는 `ocr_started_at`이 없는 파일 행을 지운다. 이후 `on_result_id`는 0행을 갱신하므로, 삭제가 실패하면 다시 지울 ID가 없다.
3. **결과 ID 없이 시작만 기록된 파일 행은 스스로 정리되지 않는다.** 요청이 실패하면 `ocr_started_at`만 남고 `ocr_deleted_at`은 비어, `purge_user_data`가 파일 행과 계약을 남긴다. 정리 작업(SCRUM-144·158)에 "ID가 없는 행"의 처리 규칙이 필요하다.
4. **계약 한 건 삭제(A19)는 아직 구현되지 않았다.** `delete_contract`는 미구현 오류를 낸다(SCRUM-157). 지금 사용자가 분석을 취소하는 방법은 내 데이터 삭제와 탈퇴뿐이다.

## 화면 문구에 반영할 점 (SCRUM-201)

`frontend/src/lib/contract-consent.ts`의 `original` 항목과 대조했다.

| 현재 문구 | 판단 |
| --- | --- |
| Microsoft Azure AI Document Intelligence (한국 지역), 원본 파일 전체 | 일치 |
| 글자 인식 서비스는 입력과 결과를 24시간 보관해요. 분석 직후 삭제 API로 지우도록 요청해요 | 일치. 덧붙이면 정확해짐: 24시간은 분석이 끝난 때부터이며, 삭제 요청에 실패해도 서비스가 자동 삭제함(실패·미완료 분석의 기준은 확인 필요) |
| 서비스에 올린 원본은 분석이 끝나거나 실패·취소되면 삭제해요 | **예외가 있음.** 컨테이너 종료나 삭제 실패 때는 바로 지워지지 않고, 지금은 수명주기 규칙(생성 1일 후, 실행 시각 비보장)만 남음. SCRUM-144 완료 전에는 예외를 알리거나 문구를 완화해야 함 |

문구를 바꾸면 동의 버전과 서버가 허용하는 버전(A15)을 함께 바꾼다. 최종 문구와 법률 판단은 이 티켓 범위가 아니다.

## 근거

- [D1] Document Intelligence 데이터·개인정보·보안: https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/document-intelligence/data-privacy-security (2026-12-01 확인)
- [D2] Delete Analyze Result REST 참조(2024-11-30): https://learn.microsoft.com/en-us/rest/api/aiservices/document-models/delete-analyze-result?view=rest-aiservices-v4.0%20(2024-11-30) (2026-12-01 확인)
- [S1] Blob 수명주기 관리, Policy execution: https://learn.microsoft.com/en-us/azure/storage/blobs/lifecycle-management-overview (2026-12-01 확인)
- 코드: `ai/src/ai_core/contract/ocr.py`·`ocr_azure.py`, `ai/src/ai_core/predict.py`, `backend/app/contracts/service.py`·`dependencies.py`, `backend/app/users/service.py`, `backend/app/storage/`
