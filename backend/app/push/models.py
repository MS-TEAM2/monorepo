"""푸시 알림 기기 테이블. 컬럼과 제약은 Notion 테이블 정의서 7장 push_devices를 따른다.

iPhone 앱의 Expo 푸시 토큰만 저장한다(Android는 푸시를 쓰지 않는다). 토큰은 사용자가 로그아웃하거나
탈퇴·내 데이터 삭제를 하면 지우고, 발송 응답이 등록 해제를 알리면 서비스가 지운다.
"""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Text, true
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base
from app.users import models as _users_models  # noqa: F401  (users 외래 키)


class PushDevice(Base):
    __tablename__ = "push_devices"
    __table_args__ = (CheckConstraint("platform IN ('ios')", name="platform"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    # `ExponentPushToken[...]`. 로그에 남기지 않는다.
    expo_token: Mapped[str] = mapped_column(Text, unique=True)
    platform: Mapped[str] = mapped_column(Text)
    # 1시간마다 오는 정기 알림(F19)을 받을지. 계약서 분석 알림(F18)과 따로 끈다.
    hourly_reminder: Mapped[bool] = mapped_column(Boolean, server_default=true())
    # 정기 알림을 마지막으로 보낸 시각. 같은 시각에 두 번 보내지 않는 데 쓴다.
    last_reminder_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
