from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    status: str = Field(examples=["ok"])
    model_loaded: bool
    survival_model_sha256: str | None = Field(
        description="서버가 로드한 생존 모델 파일의 SHA-256. 로드한 모델이 없으면 null"
    )


class DbHealthResponse(BaseModel):
    status: str = Field(examples=["ok"])
