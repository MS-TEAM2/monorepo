import tempfile
from pathlib import Path

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """환경 변수로 덮어쓴다. 비밀 값은 Key Vault → Container Apps 환경 변수로 주입한다."""

    # 실행 위치와 상관없이 항상 backend/.env 를 읽는다 (레포 루트에서 uv run 해도 같다).
    model_config = SettingsConfigDict(env_file=REPO_ROOT / "backend" / ".env", extra="ignore")

    model_path: Path = REPO_ROOT / "ai" / "artifacts" / "model.joblib"
    # 생존 진단 모델(A09). 파일이 없으면 확률 없이 손익만 준다.
    # `model_versions`에 해시가 등록된 파일만 읽는다. 배포 이미지의 경로는 Dockerfile이 정한다.
    survival_model_path: Path = REPO_ROOT / "ai" / "artifacts" / "survival.joblib"
    # 생존 모델의 자리 이력(반경·기간은 모델 파일의 history_spec, 서비스 모델은 10m·12개월)을 쓸지.
    # 끄면 12·24·36개월이 모두 업종 기준선이고 A24는 이력을 쓰는 모델을 보여 주지 않는다.
    # 코드 기본값은 끔이고, 운영은 2026-12-02 팀 결정으로 켰다(specs/survival-diagnosis/handoff.md).
    survival_location_history: bool = False
    cors_origins: list[str] = ["http://localhost:3000"]
    # 휴대폰 앱에서 PC의 개발 서버(192.168.x.x:3000)를 열 때만 쓴다. 배포 환경에는 넣지 않는다.
    cors_origin_regex: str | None = None
    database_url: str | None = None
    # 임시 원본(계약서) 보관. 비워 두면 로컬 디스크(temp_file_dir)를 쓴다.
    # 예: https://<계정>.blob.core.windows.net  — 접속은 관리 ID로 하므로 키를 넣지 않는다.
    blob_account_url: str | None = None
    blob_container: str = "temp-originals"
    temp_file_dir: Path = Path(tempfile.gettempdir()) / "ax-temp-files"

    # 소셜 로그인(A26·A27). 클라이언트 값이 없으면 그 공급자의 로그인은 503이다.
    # 배포 값의 Key Vault 비밀 이름은 infra/README.md를 따른다.
    google_client_id: str | None = None
    google_client_secret: SecretStr | None = None
    kakao_client_id: str | None = None
    kakao_client_secret: SecretStr | None = None
    # 공급자에 등록한 콜백 주소를 만드는 API 주소. 아래 세 값은 배포 환경에서 반드시 바꾼다.
    api_base_url: str = "http://localhost:8000"
    # 로그인 뒤에는 아래 두 곳으로만 돌려보낸다. 웹은 뒤에 /auth/callback을 붙인다.
    web_base_url: str = "http://localhost:3000"
    app_return_url: str = "axservice://auth/callback"
    # Expo Push API의 강화된 보안을 켰을 때만 쓰는 액세스 토큰(F18·F19). 없으면 토큰 없이 보낸다.
    # 비밀 값이라 Key Vault → Container Apps 환경 변수로 주입한다.
    expo_access_token: SecretStr | None = None
    # 로그인 시작에서 허용하는 약관 동의 버전이며 마지막 값이 현재 버전이다.
    # 웹의 TERMS_VERSION과 맞춘다. 배포 중 예전 화면이 보내는 버전도 받도록 이전 값을 남긴다.
    # draft-2026-12: 이용약관 초안 본문 반영(SCRUM-173).
    terms_versions: list[str] = ["draft-2026-11", "draft-2026-12"]
    # 동의하지 않고 가입만 한 사용자를 정리 작업이 지우기까지의 일수. 제안값이며 확정 전이다
    # (API 명세서 11장).
    unconsented_retention_days: int = 7
    # 서울시 길단위인구 제공이 중단됐을 때만 켠다(A07). 켜면 상권 요약의 분기는 점포·매출로 고르고
    # 유동인구는 마지막 정상 분기를 참고로만 보여 준다.
    population_suspended: bool = False

    # 계약서 분석(A15). 동의 문구 버전은 웹의 CONTRACT_CONSENT_VERSION과 맞추고 마지막 값이 현재다.
    # 배포 중 옛 화면이 보내는 직전 버전도 함께 받는다. 다음 문구 개정 때 뺀다.
    contract_consent_versions: list[str] = [
        "contract-draft-2026-12-04",
        "contract-draft-2026-12-06",
    ]
    # 아래 주소가 하나라도 없으면 분석할 수 없어 A15는 아무것도 저장하지 않고 503이다.
    # 인증은 관리 ID(DefaultAzureCredential)로 하므로 키를 넣지 않는다.
    azure_docintel_endpoint: str | None = None
    azure_language_endpoint: str | None = None
    azure_openai_endpoint: str | None = None
    azure_openai_deployment: str | None = None
    # 법령 검색(RAG). 아래 셋이 모두 있어야 R01–R08 밖 조항을 확인한다. 하나라도 없으면 이 확인만
    # 끄고 나머지 분석은 그대로 한다. 임베딩 주소는 azure_openai_endpoint다.
    azure_search_endpoint: str | None = None
    azure_search_index: str | None = None
    azure_openai_embedding_deployment: str | None = None
    # 동시에 도는 분석 작업 수. 측정한 값이 아니라 시작값이며 부하를 보고 조정한다.
    contract_analysis_concurrency: int = 2


settings = Settings()
