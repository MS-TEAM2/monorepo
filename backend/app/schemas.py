"""여러 도메인이 함께 쓰는 응답 모델. 다른 도메인의 schemas를 가져다 쓰지 않도록 여기에 둔다."""

from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class DeletingResponse(BaseModel):
    """삭제 요청을 받았지만 원본·OCR 보관분 등이 남아 정리 작업이 이어서 지울 때(202)."""

    status: Literal["deleting"]


# 삭제 API(A02·A12·A19·A30)의 `responses=`에 넣는다. 바로 끝나면 204다.
DELETING_RESPONSE: dict[int | str, dict[str, Any]] = {
    202: {"model": DeletingResponse, "description": "삭제가 남아 정리 작업이 이어서 한다"}
}


MAX_BULK_DELETE = 50


class BulkDeleteRequest(BaseModel):
    """선택 삭제(A39·A40) 요청. 중복은 서버가 순서를 지켜 한 번만 처리한다."""

    model_config = ConfigDict(extra="forbid")

    ids: Annotated[list[UUID], Field(min_length=1, max_length=MAX_BULK_DELETE)]


class BulkDeleteResponse(BaseModel):
    """선택 삭제 결과. 세 배열은 겹치지 않고, 합치면 요청한 id(중복 제거 후)와 같다."""

    deleted_ids: list[UUID] = Field(description="바로 지운 것")
    deleting_ids: list[UUID] = Field(
        description="정리 작업이 이어서 지울 것. 조회는 이미 404다(단건 삭제의 202와 같다)"
    )
    not_found_ids: list[UUID] = Field(
        description="다른 사용자의 것, 이미 지웠거나 삭제 요청·만료된 것"
    )


def unique_ids(ids: list[UUID]) -> list[UUID]:
    """요청 순서를 지키며 중복을 없앤다."""
    return list(dict.fromkeys(ids))
