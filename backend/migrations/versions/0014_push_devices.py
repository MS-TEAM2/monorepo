"""푸시 알림 기기 테이블 push_devices 추가

iPhone 앱의 Expo 푸시 토큰을 사용자별로 저장한다(SCRUM-378). 계약서 분석 완료 알림과 1시간 정기
알림에 쓴다. Notion 테이블 정의서 7장 `push_devices`를 따른다. 사용자 삭제 때 CASCADE로 지워진다.

새 테이블만 더하므로 이전 코드도 새 스키마로 동작한다.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "push_devices"


def upgrade() -> None:
    op.create_table(
        TABLE,
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("expo_token", sa.Text(), nullable=False),
        sa.Column("platform", sa.Text(), nullable=False),
        sa.Column("hourly_reminder", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("last_reminder_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=f"pk_{TABLE}"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=f"fk_{TABLE}_user_id_users", ondelete="CASCADE"
        ),
        sa.UniqueConstraint("expo_token", name=f"uq_{TABLE}_expo_token"),
        sa.CheckConstraint("platform IN ('ios')", name=op.f(f"ck_{TABLE}_platform")),
    )
    op.create_index(f"ix_{TABLE}_user_id", TABLE, ["user_id"])


def downgrade() -> None:
    op.drop_index(f"ix_{TABLE}_user_id", table_name=TABLE)
    op.drop_table(TABLE)
