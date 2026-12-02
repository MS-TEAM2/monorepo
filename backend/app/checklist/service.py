"""체크리스트 기록(A35–A37). 요청한 사용자의 기록만 읽고 쓴다.

요청에 사용자 id를 받지 않고 로그인한 사용자의 id로만 조회하므로 다른 사용자의 기록에는
접근할 수 없다. 커밋은 요청 하나에 한 번이다.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.checklist.models import ChecklistRecord as RecordRow
from app.checklist.schemas import (
    ChecklistRecord,
    ChecklistRecordRequest,
    ChecklistRecordResponse,
)
from app.errors import AppError
from app.explore.models import Category


def to_record(row: RecordRow) -> ChecklistRecord:
    return ChecklistRecord(
        category_id=row.category_id,
        report_type=row.report_type,
        conditions=list(row.conditions),
        done=list(row.done),
        updated_at=row.updated_at,
    )


async def get_record(db: AsyncSession, user_id: uuid.UUID) -> ChecklistRecordResponse:
    """A35. 기록이 없으면 404가 아니라 `record: null`이다(저장한 적이 없는 정상 상태)."""
    row = await db.scalar(select(RecordRow).where(RecordRow.user_id == user_id))
    return ChecklistRecordResponse(record=None if row is None else to_record(row))


async def put_record(
    db: AsyncSession, user_id: uuid.UUID, body: ChecklistRecordRequest
) -> ChecklistRecordResponse:
    """A36. 기록을 통째로 저장한다. 없으면 만들고 있으면 바꾼다(다른 업종이면 대체)."""
    is_known = await db.scalar(
        select(Category.id).where(Category.id == body.category_id, Category.is_active)
    )
    if is_known is None:
        raise AppError(422, "validation_error", "지원하지 않는 업종입니다")

    now = datetime.now(UTC)
    values = {
        "category_id": body.category_id,
        "report_type": body.report_type,
        # 순서를 지키며 중복만 제거한다. 완료 항목은 정렬해 저장한다.
        "conditions": list(dict.fromkeys(body.conditions)),
        "done": sorted(set(body.done)),
        "updated_at": now,
    }
    statement = (
        insert(RecordRow)
        .values(user_id=user_id, created_at=now, **values)
        .on_conflict_do_update(index_elements=[RecordRow.user_id], set_=values)
        .returning(RecordRow)
    )
    row = (await db.execute(statement)).scalar_one()
    # 커밋하면 속성이 만료될 수 있으므로 응답을 먼저 만든다.
    response = ChecklistRecordResponse(record=to_record(row))
    await db.commit()
    return response


async def delete_record(db: AsyncSession, user_id: uuid.UUID) -> None:
    """A37. 기록을 지운다. 기록이 없어도 같은 결과다."""
    await db.execute(delete(RecordRow).where(RecordRow.user_id == user_id))
    await db.commit()
