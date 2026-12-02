"""체크리스트 기록 테이블. 컬럼과 제약은 Notion 테이블 정의서 7장 checklist_records를 따른다.

사용자당 1행이며 1업종만 담는다. 항목 자체는 FE의 정적 파일이라 서버는 항목 id의 뜻을 모른다.
만료 컬럼은 없다. 사용자 삭제(A30)는 CASCADE로, 내 데이터 삭제(A02)는 서비스가 지운다.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.explore import models as _explore_models  # noqa: F401  (categories 외래 키)
from app.models import Base
from app.users import models as _users_models  # noqa: F401  (users 외래 키)


class ChecklistRecord(Base):
    __tablename__ = "checklist_records"
    __table_args__ = (
        CheckConstraint(
            "report_type IS NULL OR report_type IN ('일반음식점', '휴게음식점', '제과점')",
            name="report_type",
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    category_id: Mapped[str] = mapped_column(ForeignKey("categories.id"))
    # 카페·패스트푸드처럼 사용자가 고른 신고 종류. 업종으로 정해지면 NULL
    report_type: Mapped[str | None] = mapped_column(Text)
    # 고른 조건 키 배열(문자열). 중복 없음
    conditions: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    # 완료한 항목 id 배열(문자열). 중복 없음, 정렬해 저장
    done: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
