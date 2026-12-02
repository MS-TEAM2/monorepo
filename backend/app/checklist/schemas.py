from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

ReportType = Literal["일반음식점", "휴게음식점", "제과점"]
# 조건 키·항목 id는 형식만 검사한다. 항목은 FE 정적 파일이라 늘거나 보류돼도 서버를 고치지 않는다.
ConditionKey = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_]{1,32}$")]
ItemId = Annotated[str, StringConstraints(pattern=r"^[a-z0-9-]{1,64}$")]


class ChecklistRecordRequest(BaseModel):
    category_id: str = Field(
        min_length=1, max_length=32, description="A03의 업종 id", examples=["cafe"]
    )
    report_type: ReportType | None = Field(
        description="사용자가 고른 신고 종류. 업종으로 정해지면 null", examples=["휴게음식점"]
    )
    conditions: list[ConditionKey] = Field(
        max_length=20, description="고른 조건 키. 중복은 서버가 제거한다", examples=[["franchise"]]
    )
    done: list[ItemId] = Field(
        max_length=200,
        description="완료한 항목 id. 중복은 서버가 제거하고 정렬해 저장한다",
        examples=[["building-use", "lease-contract"]],
    )


class ChecklistRecord(BaseModel):
    category_id: str = Field(examples=["cafe"])
    report_type: ReportType | None = Field(examples=["휴게음식점"])
    conditions: list[str] = Field(examples=[["franchise"]])
    done: list[str] = Field(examples=[["building-use", "lease-contract"]])
    updated_at: datetime = Field(examples=["2026-12-02T00:00:00Z"])


class ChecklistRecordResponse(BaseModel):
    record: ChecklistRecord | None = Field(description="저장한 기록이 없으면 null")
