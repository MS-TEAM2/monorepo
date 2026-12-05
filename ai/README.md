# ai

전지적창업시점의 **학습·평가·추론 패키지 `ai_core`**입니다. 백엔드가 이 패키지를 import 해서 모델을 서빙하므로 별도 추론 서버는 없습니다.

## 하는 일

| 영역 | 내용 |
| --- | --- |
| 생존 진단 (`survival/`) | 업종별 Kaplan-Meier 기준선과, 업종·면적·자치구·자리 이력을 쓰는 연차별 로지스틱 모델로 12·24·36개월 생존확률을 예측합니다. 근거가 부족하면 기준선이나 `자료 부족`으로 대체합니다 |
| 데이터 수집 (`ingest/`) | 인허가·상권 자료를 읽어 좌표 변환, 행정동 매핑, 업종 매핑을 거쳐 DB에 반영합니다 |
| 계약서 분석 (`contract/`) | 개인정보 마스킹 → OCR → 조항 분리 → 법령 근거 검색 → 위험 조항 판단 |
| 샘플 모델 (`train.py` 등) | 인자 없이 돌아가는 내장 샘플 학습·평가·추론. CI 스모크 테스트에 씁니다 |

사용한 자료의 범위와 한계는 서비스의 `데이터·한계` 화면에서 공개합니다.

## 기술 스택

| 구분 | 기술 |
| --- | --- |
| 언어 | Python 3.13 |
| 모델·데이터 | scikit-learn · pandas · numpy · joblib |
| 공간 | pyproj(좌표 변환) · shapely(행정동 경계 판정) |
| Azure | Document Intelligence(OCR) · PII detection(마스킹) · OpenAI · AI Search |
| 문서 | pypdf(법령 PDF 조문 추출) |
| 학습 실행 | Azure ML (`train.yml` 워크플로, 최소 노드 0) · 모델 레지스트리 |
| 검사 | ruff · pytest |

## 폴더 구조

```text
ai/
├── src/ai_core/
│   ├── train.py · evaluate.py · predict.py   샘플 학습·평가·추론 (predict가 백엔드와의 계약)
│   ├── data.py                               내장 샘플 데이터
│   ├── survival/                             생존 모델: labels · features · baseline · hazard · model · registry · evaluate
│   ├── ingest/                               수집·전처리: 인허가, 좌표, 행정동, 업종 매핑, 적재
│   └── contract/                             계약서 분석: masking · ocr · law_* · clause_judge · risk
├── tests/                                    pytest
├── azureml/train-job.yml                     Azure ML 학습 작업
└── artifacts/                                학습 결과 (gitignore)
```

## 개발 방법

레포 루트에서 실행합니다.

```bash
uv sync --all-packages
uv run python -m ai_core.train                    # 샘플 모델 학습 → ai/artifacts/model.joblib
uv run ruff check ai && uv run pytest ai/tests    # 이 폴더의 검사
```

### 규칙 요약

전체 규칙은 [AGENTS.md](./AGENTS.md)에 있습니다.

- **노트북 대신 스크립트.** 학습·평가·추론 코드는 `src/ai_core/`에 두고 `python -m ai_core.<모듈>`로 실행합니다. 탐색용 노트북은 커밋하지 않습니다.
- **재현 가능하게.** 모든 학습은 시드를 고정하고, 인자 없이 실행하면 내장 샘플로 끝까지 돌아야 합니다.
- **추론 인터페이스는 계약입니다.** `ai_core.predict`의 `load_model`, `predict` 시그니처를 바꾸면 백엔드도 같은 PR에서 고칩니다.
- **데이터와 모델 파일은 커밋하지 않습니다.** 학습 데이터는 비식별화한 것만 쓰고 Blob Storage에, 모델은 Azure ML 모델 레지스트리에 둡니다(`ai/data/`, `ai/artifacts/`는 gitignore).
- **실험은 기록합니다.** 날짜, 티켓, 데이터 버전, 주요 하이퍼파라미터, 지표(`metrics.json`), 결론을 Notion "ML 실험 DB"에 남깁니다.
- **큰 학습은 로컬이 아니라** `train.yml` 워크플로(Azure ML)로 돌립니다. 온라인 엔드포인트와 상시 켜진 컴퓨트는 만들지 않습니다.
- 생존모델·전처리 작업은 `specs/survival-diagnosis/`와 Notion 데이터 전처리 문서를 먼저 읽습니다([docs/notion.md](../docs/notion.md)).
