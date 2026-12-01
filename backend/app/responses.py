"""여러 도메인이 함께 쓰는 응답 만들기."""

from fastapi import Response
from fastapi.responses import JSONResponse

from app.schemas import DeletingResponse


def deleted_response(finished: bool) -> Response:
    """삭제 API(A02·A12·A19·A30)의 응답. 모두 지웠으면 204, 남았으면 202(`deleting`)."""
    # Response를 직접 돌려주면 CurrentUser가 붙인 헤더가 빠지므로 여기서 다시 붙인다.
    headers = {"Cache-Control": "no-store"}
    if finished:
        return Response(status_code=204, headers=headers)
    return JSONResponse(
        DeletingResponse(status="deleting").model_dump(), status_code=202, headers=headers
    )
