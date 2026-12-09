# Azure 리소스 생성 절차

AX 담당이 1주차에 한 번 실행한다. **아래 명령은 이 레포를 만들 때 실행해 보지 못했다**(로컬에 `az`가 없었다). 한 줄씩 실행하면서 오류가 나면 `az <명령> --help`로 옵션을 확인한다.

부트캠프에서 제공한 구독은 쓸 수 있는 리전·SKU가 정책으로 제한될 수 있다. 리소스 생성이 정책 오류로 막히면 포털의 "정책 > 할당"에서 허용 범위를 확인하고 `LOCATION`이나 SKU를 바꾼다.

## 0. 변수

```bash
az login
az extension add --name ml --yes
az extension add --name containerapp --yes

export RG=rg-ax                      # 리소스 그룹 하나에 전부 (발표 후 그룹째 삭제)
export LOCATION=koreacentral
export SWA_LOCATION=eastasia         # Static Web Apps 는 지원 리전이 따로 있다
export PREFIX=axteam                 # 전역에서 유일해야 하는 이름의 접두사 (소문자·숫자)
export GH_REPO=<org>/<repo>

az group create -n $RG -l $LOCATION
```

## 1. 프론트엔드 — Static Web Apps (Free)

```bash
az staticwebapp create -n ${PREFIX}-web -g $RG -l $SWA_LOCATION --sku Free
az staticwebapp show -n ${PREFIX}-web -g $RG --query defaultHostname -o tsv
```

GitHub 연동 옵션은 쓰지 않는다. 배포는 `deploy.yml`이 한다.

## 2. 백엔드 — Container Apps (Consumption, scale-to-zero)

```bash
az containerapp env create -n ${PREFIX}-env -g $RG -l $LOCATION

az containerapp create -n ${PREFIX}-api -g $RG --environment ${PREFIX}-env \
  --image mcr.microsoft.com/k8se/quickstart:latest \
  --target-port 8000 --ingress external \
  --min-replicas 0 --max-replicas 1 \
  --cpu 0.5 --memory 1.0Gi \
  --system-assigned

az containerapp show -n ${PREFIX}-api -g $RG --query properties.configuration.ingress.fqdn -o tsv
```

- **개발 중에는 `--min-replicas 0`.** 발표일에만 `az containerapp update -n ${PREFIX}-api -g $RG --min-replicas 1`, 끝나면 다시 0.
- 이미지는 GHCR(public)에서 받으므로 레지스트리 자격 증명이 필요 없다. 첫 배포 후 GitHub의 패키지 설정에서 `backend` 패키지를 Public으로 바꾼다.
- 환경 변수: `az containerapp update -n ${PREFIX}-api -g $RG --set-env-vars 'CORS_ORIGINS=["https://<SWA 호스트>"]'`
- 계약서 분석의 Azure AI 서비스 엔드포인트도 같은 방법으로 넣는다. 비밀 값이 아니다. 인증은 앱의 관리 ID(`AZURE_CLIENT_ID`)로 하므로 키는 넣지 않는다. 관리 ID에는 `Cognitive Services User` 역할이 있어야 하고, Azure OpenAI를 부르려면 `Cognitive Services OpenAI User` 역할도 있어야 한다.

  | 이름 | 값 (팀 리소스) | 쓰는 곳 |
  | --- | --- | --- |
  | `AZURE_DOCINTEL_ENDPOINT` | `https://di-jjcs.cognitiveservices.azure.com/` | OCR (`ai_core.contract.ocr_azure`) |
  | `AZURE_LANGUAGE_ENDPOINT` | `https://lang-jjcs.cognitiveservices.azure.com/` | 개인정보 탐지 (`ai_core.contract.pii_detect`) |
  | `AZURE_OPENAI_ENDPOINT` | `https://oai-jjcs.openai.azure.com/` | 조건 추출·특약 분석 (`ai_core.contract.llm_azure`) |
  | `AZURE_OPENAI_DEPLOYMENT` | `gpt-5.4-mini` | 위와 같음 (배포 이름) |
  | `AZURE_SEARCH_ENDPOINT` | `https://as-jjcs.search.windows.net` | 법령 검색 (`ai_core.contract.law_search_azure`) |
  | `AZURE_SEARCH_INDEX` | `law-articles` | 위와 같음 (색인 이름) |
  | `AZURE_OPENAI_EMBEDDING_DEPLOYMENT` | `text-embedding-3-large` | 위와 같음 (임베딩 배포 이름, 주소는 `AZURE_OPENAI_ENDPOINT`) |

  계약서 분석은 위 표의 `AZURE_DOCINTEL_ENDPOINT`·`AZURE_LANGUAGE_ENDPOINT`·`AZURE_OPENAI_ENDPOINT`·`AZURE_OPENAI_DEPLOYMENT`가 모두 있으면 켜진다. `ca-jjcs-api`에는 2026-12-02 10:46(KST)에 `AZURE_OPENAI_DEPLOYMENT=gpt-5.4-mini`를 넣어 켰다(SCRUM-259). 끄려면 이 변수를 제거한다. 법령 검색 변수만 넣을 때는 이 값을 함께 넣지 않는다.

- 법령 검색 리소스(SCRUM-232): AI Search `as-jjcs`(Free, West US 3, `rg-jjcs-prod-krc`, 역할 기반 접근 켜짐)와 `oai-jjcs`의 `text-embedding-3-large` 배포(Standard 50). 시연 뒤 삭제 날짜는 미정이다.
  - API 관리 ID(`id-jjcs-api`)에는 `Search Index Data Reader`와 `Cognitive Services OpenAI User`가 필요하다. 조문을 적재하는 계정에는 `Search Index Data Contributor`가 필요하고, 색인을 만들거나 바꾸려면 `Search Service Contributor`도 필요하다.
  - API에는 검색 API 키를 넣지 않는다.
  - 2026-12-01에 `az containerapp exec -n ca-jjcs-api -g rg-jjcs-prod-krc --command sh`로 컨테이너에 들어가 `AzureEmbeddingClient`와 `AzureLawIndex.search`를 한 번씩 불러, API 관리 ID의 키 없는 호출을 확인했다. 검색어는 계약서 글이 아닌 일반 문구를 쓴다.
  - 법령 확인은 계약서 분석이 켜져 있고 법령 검색 변수 3개(`AZURE_SEARCH_ENDPOINT`·`AZURE_SEARCH_INDEX`·`AZURE_OPENAI_EMBEDDING_DEPLOYMENT`)가 모두 있을 때만 실행한다(SCRUM-237). 하나라도 없으면 이 확인만 끄고 A16의 `law_check`는 null이다. 마이그레이션 `0008`은 새 코드보다 먼저 적용돼야 하며, 배포 워크플로가 이를 먼저 적용한다(5-4).

## 3. DB — PostgreSQL Flexible Server (B1MS, 32GB)

```bash
az postgres flexible-server create -n ${PREFIX}-pg -g $RG -l $LOCATION \
  --tier Burstable --sku-name Standard_B1ms \
  --storage-size 32 \
  --admin-user axadmin --admin-password '<강한 비밀번호>' \
  --public-access 0.0.0.0
```

- **저장소는 32GB로.** 요금은 사용량이 아니라 프로비저닝한 용량 기준이다.
- 비밀번호는 바로 Key Vault에 넣고 다른 곳에 남기지 않는다.

## 4. 데이터·비밀 — Blob Storage, Key Vault

```bash
az storage account create -n ${PREFIX}data -g $RG -l $LOCATION --sku Standard_LRS
az storage container create --account-name ${PREFIX}data -n raw --auth-mode login
az storage container create --account-name ${PREFIX}data -n datasets --auth-mode login

az keyvault create -n ${PREFIX}-kv -g $RG -l $LOCATION --enable-rbac-authorization true
```

Container Apps의 관리 ID에 Key Vault 읽기 권한을 준다.

```bash
APP_PRINCIPAL=$(az containerapp show -n ${PREFIX}-api -g $RG --query identity.principalId -o tsv)
KV_ID=$(az keyvault show -n ${PREFIX}-kv -g $RG --query id -o tsv)
az role assignment create --assignee $APP_PRINCIPAL --role "Key Vault Secrets User" --scope $KV_ID
```

비밀 값은 Key Vault 참조로 Container Apps에 연결한다(`az containerapp secret set ... keyvaultref:<비밀 URL>,identityref:system`).

## 4-1. 소셜 로그인 앱·비밀 값 (구글·카카오)

SCRUM-172. 테스트 용도의 개발자 앱을 등록하고 비밀 값은 Key Vault(`kv-jjcs`)에만 둔다. 콘솔 등록은 사람이 직접 하고, Key Vault 값 추가는 AX 담당 승인 후 한다.

**돌아올 주소(콜백).** API의 A27 경로다. 공급자 콘솔에 정확히 이 값을 넣는다.

| 공급자 | 등록할 주소 |
| --- | --- |
| 구글 | `https://<API 호스트>/api/v1/auth/google/callback` |
| 카카오 | `https://<API 호스트>/api/v1/auth/kakao/callback` |

`<API 호스트>`는 `az containerapp show -n ${PREFIX}-api -g $RG --query properties.configuration.ingress.fqdn -o tsv` 값이다. 호스트가 바뀌면 두 콘솔의 주소도 함께 고친다.

**콘솔 설정.**
- 구글: OAuth 클라이언트(웹 애플리케이션)를 만들고 위 주소를 승인된 리디렉션 URI에 넣는다. 동의 화면은 테스트 상태로 두고 팀원을 테스트 사용자로 추가한다. 요청 범위는 `openid`만 쓴다.
- 카카오: 앱을 만들고 카카오 로그인과 OpenID Connect를 켠다. 위 주소를 Redirect URI에 넣고 동의 항목은 `openid`만 쓴다. 팀원을 테스트 사용자로 추가한다.

**설정 이름.** 값은 문서·레포·대화에 적지 않는다. Key Vault 비밀 이름과 Container Apps 환경 변수 이름은 다음과 같다.

| Key Vault 비밀 | 환경 변수 | 내용 |
| --- | --- | --- |
| `google-client-id` | `GOOGLE_CLIENT_ID` | 구글 OAuth 클라이언트 ID |
| `google-client-secret` | `GOOGLE_CLIENT_SECRET` | 구글 OAuth 클라이언트 시크릿 |
| `kakao-client-id` | `KAKAO_CLIENT_ID` | 카카오 REST API 키 |
| `kakao-client-secret` | `KAKAO_CLIENT_SECRET` | 카카오 클라이언트 시크릿 |

```bash
# 값은 터미널에서 직접 입력한다 (명령 기록에 남기지 않도록 프롬프트로 받는다)
read -rs -p "google client secret: " V; echo
az keyvault secret set --vault-name kv-jjcs -n google-client-secret --value "$V"; unset V
az containerapp secret set -n ${PREFIX}-api -g $RG \
  --secrets google-client-secret=keyvaultref:<비밀 URL>,identityref:system
az containerapp update -n ${PREFIX}-api -g $RG \
  --set-env-vars GOOGLE_CLIENT_SECRET=secretref:google-client-secret
```

앱이 이 값을 읽는 설정 항목(`backend/app/config.py`)은 SCRUM-178에서 위 환경 변수 이름으로 추가한다. 로그인 후 돌아갈 허용 주소 목록은 비밀이 아니므로 178에서 정한다.

## 5. 학습 — Azure ML (최소 노드 0)

```bash
az ml workspace create -n ${PREFIX}-ml -g $RG -l $LOCATION
az ml compute create -n cpu-cluster --type AmlCompute --size Standard_DS2_v2 \
  --min-instances 0 --max-instances 1 --idle-time-before-scale-down 300 \
  -g $RG -w ${PREFIX}-ml
```

- 클러스터 이름 `cpu-cluster`는 `ai/azureml/train-job.yml`과 맞춰야 한다.
- **Managed Online Endpoint는 만들지 않는다**(24시간 과금). 모델은 백엔드 이미지에 넣는다.
- 노트북용 컴퓨트 인스턴스를 만들었다면 자동 종료 스케줄을 반드시 건다.

## 5-1. 수집 예약 실행 (SCRUM-169, SCRUM-220)

Container Apps Job 두 개가 백엔드 이미지(`ai_core`와 Azure SDK가 모두 들어 있다)로 수집을 한 번 실행하고 끝난다. 리소스 그룹은 `rg-jjcs-prod-krc`, 환경은 `cae-jjcs`이며 AX 담당 승인 뒤에 만든다. cron은 UTC다. 두 Job 모두 2026-11-30에 이 방식으로 만들어 수동 실행했다.

| Job | cron (UTC) | 한국 시간 | 하는 일 | 걸린 시간 |
| --- | --- | --- | --- | --- |
| `job-jjcs-ingest-daily` | `0 18 * * *` | 매일 03:00 | 인허가 3종 (`python -m ai_core.ingest.schedule daily`) | 약 26분 (API 내려받기가 대부분) |
| `job-jjcs-ingest-weekly` | `0 18 * * 0` | 매주 월 03:00 | 상권분석서비스 3종, 새 분기만 (`... schedule weekly`) | 약 2분 |

- 실패하면 `ingest_runs`에 `failed`와 오류 종류가 남고, 직전 성공본은 그대로다. 종료 코드가 1이므로 Job 실행 이력에도 실패로 보인다. 다시 실행해도 같은 키로 덮어써 중복은 생기지 않는다.
- 상권분석서비스 원천 파일은 **사람이 분기마다** Blob `stjjcsdata`의 `raw/서울시_상권분석서비스/` 아래에 올린다(`01_OA-22172/*.zip`, `02_OA-22175/*.zip`, `03_OA-22178/*.csv`). 내려받은 파일 그대로, 연도별 zip은 풀지 않는다. 새 분기가 없으면 매주 실행해도 `up_to_date`로 끝난다.
- 관리 ID는 API가 쓰는 사용자 할당 ID `id-jjcs-api`를 그대로 쓴다. 이미 `kv-jjcs`의 Key Vault Secrets User와 저장소의 Storage Blob Data Contributor가 있어 새 역할 부여가 필요 없다. `DefaultAzureCredential`이 이 ID를 쓰도록 `AZURE_CLIENT_ID`에 클라이언트 ID를 넣는다.
- 선행: Key Vault의 `database-url`과 `seoul-openapi-key`(서울 열린데이터광장 인증키, `daily`만), `regions`의 행정동 경계(`daily`만, 아래), Blob의 원천 파일(`weekly`만).
- **행정동 경계는 Job이 아니라 한 번만 적재한다.** `daily`는 경계가 없으면 반영하지 않고 실패로 남긴다. 경계 파일은 vuski/admdongkor `ver20261001` GeoJSON(파일 이름의 `ver…`에서 기준일을 읽는다)과 행안부 주민등록 인구 및 세대 현황 읍면동 CSV(cp949)다. 먼저 `--dry-run`으로 동 목록이 일치하는지 본다.

  ```bash
  uv run python -m ai_core.ingest.boundaries --geojson <파일>.geojson --dongs <행안부>.csv --dry-run
  DATABASE_URL=<접속 문자열> uv run python -m ai_core.ingest.boundaries --geojson <파일>.geojson --dongs <행안부>.csv
  ```

### Job 만들기

`az containerapp job create`의 `--args`에는 `-`로 시작하는 값(`-m`, `-c`)을 줄 수 없다(`-c`는 `--cpu`의 약어와 겹쳐 인자 오류가 난다). **YAML 파일(`--yaml`)로 만든다.** YAML을 주면 다른 플래그는 무시된다. 이미지는 `latest` 태그가 없고 커밋 SHA 태그만 있으므로 API가 쓰는 이미지를 따라간다(수집 코드가 들어 있는 커밋 이후여야 한다).

```bash
RG=rg-jjcs-prod-krc
IMAGE=$(az containerapp show -n ca-jjcs-api -g $RG --query 'properties.template.containers[0].image' -o tsv)
MI=$(az identity show -n id-jjcs-api -g $RG --query id -o tsv)
MI_CLIENT=$(az identity show -n id-jjcs-api -g $RG --query clientId -o tsv)
ENV_ID=$(az containerapp env show -n cae-jjcs -g $RG --query id -o tsv)
KV_DB=$(az keyvault secret show --vault-name kv-jjcs -n database-url --query id -o tsv)
KV_KEY=$(az keyvault secret show --vault-name kv-jjcs -n seoul-openapi-key --query id -o tsv)
```

`job-daily.yaml` (`$…` 자리는 위 값으로 채운다). 비밀 값은 Key Vault 참조라 파일에 들어가지 않는다.

```yaml
location: westus3
identity:
  type: UserAssigned
  userAssignedIdentities:
    $MI: {}
properties:
  environmentId: $ENV_ID
  configuration:
    triggerType: Schedule
    replicaTimeout: 3600        # daily는 약 26분. 여유를 둔다
    replicaRetryLimit: 0        # 재시도하지 않고 다음 주기에 다시 한다
    scheduleTriggerConfig:
      cronExpression: "0 18 * * *"
      parallelism: 1
      replicaCompletionCount: 1
    secrets:
      - name: database-url
        keyVaultUrl: $KV_DB
        identity: $MI
      - name: seoul-openapi-key
        keyVaultUrl: $KV_KEY
        identity: $MI
  template:
    containers:
      - name: ingest
        image: $IMAGE
        command: ["python"]
        args: ["-m", "ai_core.ingest.schedule", "daily"]
        env:
          - name: DATABASE_URL
            secretRef: database-url
          - name: SEOUL_OPENAPI_KEY
            secretRef: seoul-openapi-key
          - name: AZURE_CLIENT_ID
            value: $MI_CLIENT
        resources:
          cpu: 1.0
          memory: 2Gi
```

`weekly`는 같은 형식에서 아래만 다르다: Job 이름 `job-jjcs-ingest-weekly`, `cronExpression: "0 18 * * 0"`, `seoul-openapi-key` 비밀과 `SEOUL_OPENAPI_KEY` 환경 변수 없음, 원천 파일을 먼저 내려받는 시작 명령.

```yaml
        command: ["/bin/sh"]
        args:
          - "-c"
          - "python -m app.jobs.download_raw --account-url https://stjjcsdata.blob.core.windows.net --container raw --prefix 서울시_상권분석서비스/ --dest /tmp/stats && python -m ai_core.ingest.schedule weekly --stats-dir /tmp/stats"
```

```bash
az containerapp job create -n job-jjcs-ingest-daily -g $RG --yaml job-daily.yaml
az containerapp job start  -n job-jjcs-ingest-daily -g $RG      # 바로 한 번 실행
```

### 확인하기

- 실행 상태: `az containerapp job execution list -n <Job 이름> -g $RG -o table`
- 결과: DB의 `ingest_runs` 최근 행(`status`, `base_quarter`, `row_count`)과 각 테이블 행 수
- 로그: 환경의 Log Analytics에 쌓인다. `az monitor log-analytics query -w <워크스페이스 customerId> --analytics-query "ContainerAppConsoleLogs_CL | where ContainerGroupName_s startswith '<실행 이름>' | project TimeGenerated, Log_s"`. Job 종료 사유는 `ContainerAppSystemLogs_CL`에서 본다.
- 새 수집 코드를 배포한 뒤에는 Job의 이미지를 새 API 이미지로 바꾼다: `az containerapp job update -n <Job 이름> -g $RG --image $IMAGE`

## 5-2. 정리 작업 (SCRUM-158)

Container Apps Job 하나가 백엔드 이미지로 `python -m app.jobs.cleanup`을 한 번 실행하고 끝난다. 5-1의 수집 Job과 같은 리소스 그룹·환경·관리 ID(`id-jjcs-api`)를 쓰며 AX 담당 승인 뒤에 만든다. **코드는 SCRUM-158 PR에 있고, Job은 머지 뒤 이 절차로 따로 만든다.**

| Job | cron (UTC) | 한국 시간 | 하는 일 |
| --- | --- | --- | --- |
| `job-jjcs-cleanup` | `0 17 * * *` | 매일 02:00 | 만료 세션·로그인 요청, 10분 넘게 멈춘 분석 계약의 실패 처리, 실패·삭제 요청·만료 계약에 남은 OCR 보관분과 원본, 만료·삭제 요청 뒤 남은 진단·계약, 탈퇴 요청 뒤 남은 사용자, 동의하지 않고 7일 지난 사용자 |

- **운영에는 2026-12-02 11:33(KST)에 만들었다**(이미지 `02df6bb`, SCRUM-144(#204)의 변경은 아직 포함하지 않는다). 새 API 이미지를 배포해도 Job의 이미지는 자동으로 바뀌지 않는다. `deploy.yml`이 이 Job을 갱신하지 않으므로 정리 로직이 바뀌면 아래의 `az containerapp job update`로 직접 바꾼다. 운영 Job에는 `AZURE_DOCINTEL_ENDPOINT`가 아직 없으므로 SCRUM-144 이후 이미지로 올릴 때 `--set-env-vars AZURE_DOCINTEL_ENDPOINT=...`도 함께 넣는다.
- 수집 Job(03:00)과 겹치지 않게 02:00으로 한다. 정리는 DB와 임시 원본(Blob)을 쓰고, 남은 OCR 보관분을 지울 때만 OCR 서비스(Document Intelligence)의 삭제 API를 부른다.
- 다시 실행해도 안전하다. 단계마다 따로 실행해 한 단계가 실패해도 다음 단계는 계속하고, 실패한 단계가 있으면 종료 코드가 1이라 Job 실행 이력에도 실패로 보인다. 못 지운 삭제는 다음 실행이 이어서 지운다.
- 출력과 로그에는 개수만 남는다(예: `{"counts": {...}, "failed": []}`). 사용자·계약 ID, 주소, 예외 메시지는 남기지 않는다.
- 동의하지 않은 사용자를 지우기까지의 일수는 환경 변수 `UNCONSENTED_RETENTION_DAYS`(기본 7)로 바꾼다. 7일은 제안값이며 API 명세서 11장 확인 항목이다.
- 10분 넘게 갱신되지 않은 처리 중 계약은 실패(`timeout`)로 바꾸고(SCRUM-144), 결과 ID가 남은 OCR 보관분은 그 ID로 삭제 API를 불러 지운다. 지우지 못하면 다음 실행이 다시 시도하고 그 계약은 남는다(출력의 `ocr_leftovers_remaining`, `contracts_remaining`, `failed_originals_remaining`). `AZURE_DOCINTEL_ENDPOINT`가 없으면 OCR 삭제 단계를 건너뛰고 `ocr_leftovers_skipped: 1`로 보고한다(원본 삭제와 실패 처리는 계속한다). OCR 서비스는 분석이 끝난 뒤 24시간이 지나면 자동으로 지운다.
- 필요한 값은 API와 같다: Key Vault의 `database-url`, 임시 원본 저장소 주소 `BLOB_ACCOUNT_URL`(`https://stjjcscontract.blob.core.windows.net`), 관리 ID의 `AZURE_CLIENT_ID`, OCR 삭제용 `AZURE_DOCINTEL_ENDPOINT`(`https://di-jjcs.cognitiveservices.azure.com/`, 5절 표와 같음). 관리 ID `id-jjcs-api`에는 `di-jjcs`의 `Cognitive Services User` 역할이 있어야 한다(API 앱과 같은 ID라 이미 있다). 컨테이너 이름은 기본값 `temp-originals`를 쓴다.

`job-cleanup.yaml` (`$…` 자리는 5-1의 값으로 채운다):

```yaml
location: westus3
identity:
  type: UserAssigned
  userAssignedIdentities:
    $MI: {}
properties:
  environmentId: $ENV_ID
  configuration:
    triggerType: Schedule
    replicaTimeout: 1800
    replicaRetryLimit: 0        # 재시도하지 않고 다음 주기에 다시 한다
    scheduleTriggerConfig:
      cronExpression: "0 17 * * *"
      parallelism: 1
      replicaCompletionCount: 1
    secrets:
      - name: database-url
        keyVaultUrl: $KV_DB
        identity: $MI
  template:
    containers:
      - name: cleanup
        image: $IMAGE
        command: ["python"]
        args: ["-m", "app.jobs.cleanup"]
        env:
          - name: DATABASE_URL
            secretRef: database-url
          - name: BLOB_ACCOUNT_URL
            value: https://stjjcscontract.blob.core.windows.net
          - name: AZURE_CLIENT_ID
            value: $MI_CLIENT
          - name: AZURE_DOCINTEL_ENDPOINT
            value: https://di-jjcs.cognitiveservices.azure.com/
        resources:
          cpu: 0.5
          memory: 1Gi
```

이미 만든 Job에는 환경 변수만 추가한다: `az containerapp job update -n job-jjcs-cleanup -g $RG --set-env-vars AZURE_DOCINTEL_ENDPOINT=https://di-jjcs.cognitiveservices.azure.com/`

```bash
az containerapp job create -n job-jjcs-cleanup -g $RG --yaml job-cleanup.yaml
az containerapp job start  -n job-jjcs-cleanup -g $RG      # 바로 한 번 실행
```

확인: `az containerapp job execution list -n job-jjcs-cleanup -g $RG -o table`와 5-1의 로그 조회 명령. 새 코드를 배포한 뒤에는 Job의 이미지를 새 API 이미지로 바꾼다: `az containerapp job update -n job-jjcs-cleanup -g $RG --image $IMAGE`

## 5-3. 생존 모델 배포와 사용 모델 지정 (SCRUM-243)

`deploy.yml`은 GitHub Variables에 지정한 생존 모델 파일을 이미지에 넣고, 새 리비전이 그 파일을 로드한 것을 확인한 뒤에만 `model_versions`의 사용 모델(`is_active`)을 옮긴다. 판정은 `backend/deploy/survival_model.py`다.

변수가 비어 있으면 생존 모델 없이 배포하고 사용 모델 지정은 건너뛴다.

**처음 배포는 자리 이력을 끈 채로 했다(SCRUM-272).** API의 환경 변수 `SURVIVAL_LOCATION_HISTORY`는 기본값이 꺼짐이라 넣지 않으면 된다. 끄면 12·24·36개월이 모두 서울 업종별 Kaplan-Meier 기준선이고, 좌표 주변 매장을 읽지 않으며, A24의 `model`은 사용 모델을 지정해도 null이다. 이 상태의 배포는 좌표 확인(SCRUM-254)을 기다리지 않는다.

**자리 이력은 아래를 모두 끝낸 뒤에 켜기로 했다.** Azure 리소스 설정 변경이라 AX 담당 승인 뒤에 한다. 2026-12-02에는 팀 회의 결정과 AX 승인으로 1·2번 전에 시험용으로 켰고(SCRUM-273), 같은 날 1·2번을 정리해 **정식으로 켠 상태**다. 이력을 세는 일치 범위는 2m에서 최대 10m로 넓히기로 했다(반경 변경 구현은 아직, `specs/survival-diagnosis/handoff.md`).

1. 화면이 진단에 선택한 위치의 좌표를 보내도록 고친다. (SCRUM-298·301에서 완료)
2. 화면 좌표와 인허가 좌표의 일치를 확인하고 팀이 켜기로 결정해 근거를 기록한다(SCRUM-254). (2026-12-02 팀 결정, 일치 범위 최대 10m)
3. `az containerapp update -n ca-jjcs-api -g $RG --set-env-vars SURVIVAL_LOCATION_HISTORY=true`로 켠다. 끌 때는 값을 `false`로 넣는다. 이미지 배포로는 이 값이 바뀌지 않는다.

### 순서

| 순서 | 하는 일 | 실패하면 |
| --- | --- | --- |
| 1 | 변수 확인. 셋 중 일부만 있거나 형식이 틀리면 중단 | 배포 전에 중단 |
| 2 | Azure ML에서 **지정한 버전**을 내려받아 SHA-256 대조 (최신 버전을 고르지 않고 재학습하지 않음) | 배포 전에 중단 |
| 3 | 실행마다 다른 이름으로 새 리비전 배포 | 워크플로 실패 |
| 4 | **새 리비전의 주소**로 `/health`를 불러 `survival_model_sha256` 대조. 앱 공용 주소는 새 리비전이 실패해도 이전 리비전이 답해 쓰지 않음 | 워크플로 실패, 사용 모델 유지 |
| 5 | Job `job-jjcs-model-activate`의 이미지를 새 이미지로 바꿔 실행 | 워크플로 실패, 사용 모델 유지 |

모델 변수가 없는 배포도 4번까지 확인한다(로드한 해시가 없어야 함).

### 한 번만: 활성화 Job 만들기

AX 담당 승인 뒤에 만든다. GitHub 러너는 DB 주소를 읽지 않는다. Job이 5-1의 수집 Job처럼 `id-jjcs-api`와 Key Vault 참조로 `database-url`을 받아, 방금 확인한 이미지 안의 파일 해시로 사용 모델을 옮긴다. 새 역할과 방화벽 규칙은 추가하지 않는다. 수동 실행이라 실행할 때만 과금된다.

`job-activate.yaml` (`$…` 자리는 5-1의 "Job 만들기" 명령으로 채운다. `seoul-openapi-key`는 쓰지 않는다):

- `az keyvault secret show`로 `$KV_DB`를 구하려면 비밀 읽기 권한이 필요하다. 권한이 없으면 수집 Job의 참조를 그대로 쓴다(2026-12-02 이 방법으로 만들었다).

  ```bash
  KV_DB=$(az containerapp job show -n job-jjcs-ingest-daily -g $RG \
    --query "properties.configuration.secrets[?name=='database-url'].keyVaultUrl | [0]" -o tsv)
  ```

```yaml
location: westus3
identity:
  type: UserAssigned
  userAssignedIdentities:
    $MI: {}
properties:
  environmentId: $ENV_ID
  configuration:
    triggerType: Manual
    replicaTimeout: 300         # 측정한 값이 아니라 시작값이다
    replicaRetryLimit: 0        # 실패하면 워크플로를 다시 실행한다
    manualTriggerConfig:
      parallelism: 1
      replicaCompletionCount: 1
    secrets:
      - name: database-url
        keyVaultUrl: $KV_DB
        identity: $MI
  template:
    containers:
      - name: activate
        image: $IMAGE
        command: ["python"]
        args: ["-m", "ai_core.survival.registry", "activate", "--model", "/app/ai/artifacts/survival.joblib"]
        env:
          - name: DATABASE_URL
            secretRef: database-url
        resources:
          cpu: 0.5
          memory: 1Gi
```

```bash
az containerapp job create -n job-jjcs-model-activate -g $RG --yaml job-activate.yaml
```

만들 때는 실행하지 않는다. 모델 파일이 없는 이미지로 실행하면 실패한다. 2026-12-02에 만들었다. 이미지는 매 배포에서 워크플로가 바꾼다.

### 모델 지정·교체

1. 배포할 파일 하나를 정한다. `model_versions`에 등록한다(`python -m ai_core.survival.registry register`, `specs/survival-diagnosis/handoff.md`). 등록하지 않은 파일은 서버가 로드하지 않는다.
   - 로컬에서 운영 DB에 등록하려면 `kv-jjcs`의 `database-url`을 읽을 권한이 필요하다. 2026-12-02에는 이 비밀 하나에만 `Key Vault Secrets User`를 잠시 부여하고 등록한 뒤 회수했다. 주소는 환경 변수로만 넘기고 출력하지 않는다.
   - 등록 전에 운영 DB가 최신 마이그레이션인지 확인한다(`alembic current`). 마이그레이션은 배포 워크플로가 적용하므로(5-4) 새 마이그레이션이 든 PR이 머지·배포된 뒤여야 한다.
2. **같은 파일**을 Azure ML 모델 레지스트리에 올린다. 파일 이름은 `survival.joblib`이어야 한다.

   - `az ml` 확장 설치가 `No module named pip`로 실패하면 azure-cli 환경에 pip이 없는 것이다. uv tool로 설치했다면 `uv pip install --python ~/.local/share/uv/tools/azure-cli/bin/python pip` 뒤 다시 설치한다.
   - 올린 뒤 `az ml model download`로 받아 SHA-256이 같은지 확인한다.

   ```bash
   az ml model create --name <모델 이름> --version <숫자> --type custom_model \
     --path <폴더>/survival.joblib -g $RG -w <워크스페이스>
   sha256sum <폴더>/survival.joblib
   ```

3. GitHub Variables를 넣는다.

   | 이름 | 값 |
   | --- | --- |
   | `AML_WORKSPACE` | 모델을 올린 워크스페이스 |
   | `SURVIVAL_AML_MODEL_NAME` | 모델 이름 |
   | `SURVIVAL_AML_MODEL_VERSION` | 모델 버전(숫자) |
   | `SURVIVAL_MODEL_SHA256` | 2번의 SHA-256(소문자 64자) |
   | `AZURE_ACTIVATE_JOB` | `job-jjcs-model-activate` |

4. `gh workflow run deploy.yml --ref main`으로 배포한다. 변수만 바꿔서는 배포되지 않는다. 변수는 다음 main 머지의 배포에도 쓰이므로 1·2번을 끝낸 뒤에 넣는다.

### 이전 모델로 되돌리기

`SURVIVAL_AML_MODEL_NAME`·`SURVIVAL_AML_MODEL_VERSION`·`SURVIVAL_MODEL_SHA256`을 이전 값으로 바꾸고 `gh workflow run deploy.yml --ref main`을 실행한다. 지금 main의 코드에 이전 모델을 넣어 배포하며, 확인에 성공하면 사용 모델도 이전 행이 된다. 그래서 등록한 행과 레지스트리의 모델 버전은 지우지 않는다.

- **`az containerapp update --image <이전 이미지>`만 하면 사용 모델은 바뀌지 않는다.** 급히 이렇게 되돌렸다면 새 리비전의 `/health`에서 `survival_model_sha256`을 확인하고, 그 값이 있을 때만 Job의 이미지를 같은 이전 이미지로 바꿔 실행한다(`az containerapp job update` 뒤 `az containerapp job start`). 이 항목이 없는 이전 이미지(SCRUM-243 전)는 생존 모델을 읽지 않으므로 Job을 실행하지 않는다.
- 이때 GitHub Variables도 함께 되돌리지 않으면 다음 배포가 새 모델을 다시 넣는다.
- 생존 모델 변수를 지우고 배포하면 모델 없이 동작하지만 `is_active`는 마지막 모델에 남는다. 데이터 상태 화면이 쓰지 않는 모델을 보여 줄 수 있다.

### 실패했을 때

| 실패한 단계 | 상태 | 할 일 |
| --- | --- | --- |
| 설정 확인, 모델 준비 | 서비스와 사용 모델 모두 그대로 | 변수나 레지스트리의 파일을 고치고 다시 실행 |
| 새 리비전이 실패하거나 준비되지 않음 | 이전 리비전이 계속 응답하고 사용 모델 유지 | 리비전 로그 확인 |
| 로드한 해시가 없거나 다름 | **새 리비전이 이미 응답 중일 수 있다.** 사용 모델은 유지 | 서버 로그의 경고 확인. 등록 누락이면 등록 후 다시 실행. DB를 잠깐 못 읽은 것이면 다시 실행. 계속 실패하면 위의 방법으로 되돌림 |
| 사용 모델 지정 | 새 모델로 서비스 중이고 사용 모델은 이전 값(결과 확인 실패면 바뀌었을 수 있음) | Job 로그를 확인하고 워크플로를 다시 실행. 이미 지정됐으면 그대로 성공 |

- 로드에 실패하는 파일처럼 새 리비전으로 넘어간 뒤에야 드러나는 문제는 자동으로 되돌리지 않는다.
- 워크플로는 `gh run rerun <실행 ID>`로 다시 실행할 수 있다. 오래된 실행을 다시 돌리면 그때의 코드가 배포되므로, 그 뒤에 main이 바뀌었으면 `gh workflow run deploy.yml --ref main`을 쓴다.

## 5-4. 배포 전 DB 마이그레이션 (SCRUM-266)

`deploy.yml`의 backend 잡은 이미지를 빌드한 뒤, **그 이미지**로 Container Apps Job `job-jjcs-migrate`를 실행해 `alembic upgrade head`를 적용한다. 성공해야 새 리비전을 배포하고, 실패하면 워크플로가 멈춰 새 리비전이 만들어지지 않는다. 프론트(`frontend` 잡)는 backend 잡이 성공한 뒤에만 배포한다. 새 API에 의존할 수 있기 때문이다. 판정은 `backend/deploy/migrate_db.py`다.

GitHub 러너는 DB 주소를 읽지 않는다. Job이 5-3의 활성화 Job처럼 `id-jjcs-api`와 Key Vault 참조로 `database-url`을 받는다. 배포 기록에는 Job 이름·이미지·실행 상태만 남는다. 이미 최신이면 DB를 바꾸지 않고 성공한다.

`AZURE_MIGRATE_JOB`(7번)이 비어 있으면 경고만 남기고 이 단계를 건너뛴다. 그동안은 아래 "수동 실행"으로 직접 적용한다.

### 한 번만: 마이그레이션 Job 만들기

**Azure 리소스 생성이므로 AX 담당 승인 뒤에 만든다.** 5-3의 "활성화 Job 만들기"와 같은 변수(`$MI`·`$ENV_ID`·`$KV_DB`·`$IMAGE`)를 쓰고, 컨테이너의 명령만 다르다. 새 역할과 방화벽 규칙은 추가하지 않는다. 수동 실행이라 실행할 때만 과금된다.

`job-migrate.yaml`:

```yaml
location: westus3
identity:
  type: UserAssigned
  userAssignedIdentities:
    $MI: {}
properties:
  environmentId: $ENV_ID
  configuration:
    triggerType: Manual
    replicaTimeout: 600         # 측정한 값이 아니라 시작값이다. migrate_db.py의 대기 시간(900초)보다 짧게 둔다
    replicaRetryLimit: 0        # 실패하면 원인을 고치고 워크플로를 다시 실행한다
    manualTriggerConfig:
      parallelism: 1
      replicaCompletionCount: 1
    secrets:
      - name: database-url
        keyVaultUrl: $KV_DB
        identity: $MI
  template:
    containers:
      - name: migrate
        image: $IMAGE
        command: ["alembic"]
        args: ["-c", "/app/backend/alembic.ini", "upgrade", "head"]
        env:
          - name: DATABASE_URL
            secretRef: database-url
        resources:
          cpu: 0.5
          memory: 1Gi
```

```bash
az containerapp job create -n job-jjcs-migrate -g $RG --yaml job-migrate.yaml
gh variable set AZURE_MIGRATE_JOB --body job-jjcs-migrate
```

만들 때는 실행하지 않는다. 이미지는 매 배포에서 워크플로가 바꾼다.

### 이전 코드와 호환되는 마이그레이션만 쓴다

마이그레이션은 새 리비전보다 먼저 적용되므로, 적용 중과 직후에는 **이전 코드**가 새 스키마로 동작해야 한다. 한 PR에 이전 코드가 깨지는 변경을 넣지 않는다.

| 하려는 일 | 이렇게 나눈다 |
| --- | --- |
| 열·테이블 추가 | 한 번에 가능. 새 열은 NULL 허용이거나 기본값이 있어야 한다 |
| 열 삭제·이름 변경·타입 변경 | 1) 새 열을 추가하고 코드가 둘 다 쓰게 배포 2) 다음 PR에서 옛 열 삭제 |
| NOT NULL·CHECK 추가 | 이전 코드가 넣는 값이 통과하는 경우만 한 번에. 아니면 코드를 먼저 배포한 뒤 제약을 건다 |

되돌리기(`downgrade`)는 자동으로 하지 않는다. 배포가 실패해도 이미 적용된 마이그레이션은 그대로이며, 이전 코드와 호환되도록 쓰는 것이 복구 방법이다.

### 수동 실행

```bash
# 배포하지 않고 지금 main의 이미지로 적용
IMAGE=$(az containerapp show -n ca-jjcs-api -g $RG --query 'properties.template.containers[0].image' -o tsv)
python3 backend/deploy/migrate_db.py --job job-jjcs-migrate --resource-group $RG --image "$IMAGE"
```

적용할 마이그레이션이 든 이미지로 실행해야 한다. 지금 API 이미지에는 아직 배포하지 않은 마이그레이션 파일이 없다.

### 실패했을 때

| 상황 | 상태 | 할 일 |
| --- | --- | --- |
| 마이그레이션 단계 실패 | 새 리비전은 없고 이전 리비전이 응답한다. 프론트도 배포되지 않는다. 일부 변경은 적용됐을 수 있다 | `az containerapp job execution list -n job-jjcs-migrate -g $RG`로 실행 이름을 찾고 `az containerapp job logs show`로 로그를 읽는다. 원인을 고친 새 PR을 머지하거나 `gh run rerun <실행 ID>`로 다시 실행한다 |
| 대기 시간 초과 | Job은 계속 돌고 있을 수 있다 | Job 실행 상태를 확인한 뒤, 끝났으면 워크플로를 다시 실행한다. 이미 적용됐으면 그대로 성공한다 |
| 마이그레이션은 성공했는데 뒤 단계 실패 | DB만 새 스키마이고 이전 코드가 응답한다 | 위 호환 규칙을 지켰다면 서비스에 영향이 없다. 워크플로를 다시 실행한다 |

- 오래된 실행을 다시 돌리면 그때의 이미지·마이그레이션이 쓰이므로, 그 뒤에 main이 바뀌었으면 `gh workflow run deploy.yml --ref main`을 쓴다.

## 6. GitHub Actions OIDC

```bash
APP_ID=$(az ad app create --display-name ${PREFIX}-github --query appId -o tsv)
az ad sp create --id $APP_ID
SUB_ID=$(az account show --query id -o tsv)
az role assignment create --assignee $APP_ID --role Contributor \
  --scope /subscriptions/$SUB_ID/resourceGroups/$RG

# main 배포용 자격 증명. PR 미리보기는 쓰지 않으므로 PR용 자격 증명은 만들지 않는다.
az ad app federated-credential create --id $APP_ID --parameters '{
  "name": "github-main",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:'$GH_REPO':ref:refs/heads/main",
  "audiences": ["api://AzureADTokenExchange"]
}'

echo "AZURE_CLIENT_ID=$APP_ID"
echo "AZURE_TENANT_ID=$(az account show --query tenantId -o tsv)"
echo "AZURE_SUBSCRIPTION_ID=$SUB_ID"
```

테넌트에서 앱 등록 권한이 없으면 `az ad app create`가 실패한다. 그 경우 부트캠프 운영 측에 앱 등록 또는 서비스 주체 발급을 요청한다.

## 7. GitHub 레포 Variables

Settings → Secrets and variables → Actions → **Variables** (비밀이 아니므로 Variables에 둔다).

| 이름 | 값 |
| --- | --- |
| `AZURE_CLIENT_ID` / `AZURE_TENANT_ID` / `AZURE_SUBSCRIPTION_ID` | 6번 출력 |
| `AZURE_RESOURCE_GROUP` | `rg-ax` |
| `AZURE_SWA_NAME` | `<PREFIX>-web` |
| `AZURE_CONTAINER_APP` | `<PREFIX>-api` |
| `API_BASE_URL` | 운영 도메인 연결 뒤 `https://api.jeonji-official.store`, 그 전에는 `https://<Container Apps FQDN>` (7-1 순서를 지킨다) |
| `AML_WORKSPACE` | `<PREFIX>-ml` |
| `AML_MODEL_NAME` | 등록할 모델 이름. 비워 두면 배포 때 샘플 모델을 학습해 넣는다 |
| `SURVIVAL_AML_MODEL_NAME` / `SURVIVAL_AML_MODEL_VERSION` / `SURVIVAL_MODEL_SHA256` / `AZURE_ACTIVATE_JOB` | 생존 모델 배포(5-3). 비워 두면 생존 모델 없이 배포한다 |
| `AZURE_MIGRATE_JOB` | 마이그레이션 Job 이름 `job-jjcs-migrate`(5-4). 비워 두면 경고만 남기고 마이그레이션을 건너뛴다 |
| `AZURE_REMINDER_JOB` | 정기 알림 Job 이름 `job-jjcs-reminder`. 배포 때 API와 같은 이미지로 바꾼다. 비워 두면 경고만 남기고 건너뛴다. 등록: `gh variable set AZURE_REMINDER_JOB --body job-jjcs-reminder` |

`AZURE_CLIENT_ID`를 넣기 전까지 `deploy.yml`은 모든 잡을 건너뛴다.

## 7-1. 운영 도메인 (SCRUM-339)

도메인 `jeonji-official.store`는 가비아 DNS를 쓴다. 대표 주소는 아래와 같다. 코드에는 주소가 박혀 있지 않고 환경 변수·Variables·외부 콘솔 값으로만 들어간다.

| 대상 | 주소 | DNS (가비아) | 비고 |
| --- | --- | --- | --- |
| 웹 | `https://www.jeonji-official.store` | `www` CNAME → SWA 기본 호스트 (끝에 `.`) | SWA 사용자 지정 도메인에서 CNAME 검증. 인증서는 자동 발급 |
| API | `https://api.jeonji-official.store` | `api` CNAME → Container Apps FQDN, `asuid.api` TXT → 도메인 검증 ID | Container Apps에서 호스트명 추가·관리형 인증서 바인딩 |
| 루트 | `jeonji-official.store` | 가비아 URL 포워딩(301) → `https://www.jeonji-official.store` | 이 SWA 리소스는 루트 A 레코드를 지원하지 않는다. 포워딩은 HTTPS 인증서를 처리하지 않으므로 안내·앱·QR에는 `www`를 쓴다 |

**API 도메인 연결** (AX 담당 승인 후 실행. 이 명령은 실행해 보지 못했다)

```bash
az containerapp show -n ${PREFIX}-api -g $RG --query properties.customDomainVerificationId -o tsv   # asuid.api TXT 값
# 가비아에 api CNAME, asuid.api TXT를 넣은 뒤
az containerapp hostname add  -n ${PREFIX}-api -g $RG --hostname api.jeonji-official.store
az containerapp hostname bind -n ${PREFIX}-api -g $RG --hostname api.jeonji-official.store \
  --environment <Container Apps 환경 이름> --validation-method CNAME
```

포털에서 할 때(한글 화면): 앱 → 네트워킹 → **사용자 지정 도메인**에서 도메인을 추가하면 `바인딩 없음` 상태가 된다. 인증서 선택 창이 비어 있으면 **Container Apps 환경 → 인증서 → 관리되는 인증서**에서 `api.jeonji-official.store`(CNAME 검증)를 먼저 만들고, 상태가 발급됨이 되면 앱의 **바인딩 추가**에서 그 인증서를 고른다. 발급 중에는 앱이 꺼져 있으면(scale-to-zero) 실패하므로 앱 주소를 한 번 열어 깨워 둔다.

테넌트 정책(조건부 액세스, 오류 530035)으로 로컬 `az login`이 막힐 수 있다. 그때는 우회하지 말고 포털의 Cloud Shell이나 포털 화면으로 작업한다.

**값을 바꾸는 순서.** 반대로 하면 배포된 웹이 CORS로 막힌다.

1. 백엔드 환경 변수를 먼저 바꾼다. 옛 주소는 전환이 끝날 때까지 `CORS_ORIGINS`에 남긴다.

   ```bash
   az containerapp update -n ${PREFIX}-api -g $RG --set-env-vars \
     'CORS_ORIGINS=["https://www.jeonji-official.store","https://<옛 SWA 호스트>"]' \
     API_BASE_URL=https://api.jeonji-official.store \
     WEB_BASE_URL=https://www.jeonji-official.store
   ```

2. 확인: `https://api.jeonji-official.store`가 인증서 경고 없이 응답하고, `Origin: https://www.jeonji-official.store`의 사전 요청(OPTIONS)에 `access-control-allow-origin`이 돌아온다.
3. 레포 Variables `API_BASE_URL`을 `https://api.jeonji-official.store`로 바꾸고 `deploy.yml`을 실행(main 머지 또는 `workflow_dispatch`)해 웹을 다시 배포한다.
4. 앱: EAS `preview`·`production` 환경에 `EXPO_PUBLIC_WEB_URL`을 웹 주소로, `EXPO_PUBLIC_API_BASE_URL`을 웹 빌드의 `API_BASE_URL`과 같은 HTTPS API 주소로 등록한다. 예: `eas env:set --name EXPO_PUBLIC_API_BASE_URL --value https://api.jeonji-official.store --environment preview --visibility plaintext` (production도 같은 방식). 앱은 API 출처 설정이 없으면 시스템 인증 브라우저를 열지 않는다. 앱은 심사 때문에 늦게 배포되므로 옛 SWA 주소도 당분간 살려 둔다.
5. 외부 콘솔(사람이 직접): 카카오·구글 콜백(`https://api.jeonji-official.store/api/v1/auth/{google,kakao}/callback`), 카카오 웹 도메인·JS 키, 네이버 지도 Web 서비스 URL에 새 주소를 **추가**한다. 옛 주소는 전환이 끝난 뒤에 지운다.

## 8. 비용 장치

- [ ] 포털 Cost Management → 예산: 부트캠프 제공 한도의 50%·80%에서 이메일 알림
- [ ] 학습 클러스터 최소 노드 0 확인
- [ ] Container Apps 최소 레플리카 0 확인
- [ ] PostgreSQL 저장소 32GB 이하 확인
- [ ] 발표 후: `az group delete -n $RG`
