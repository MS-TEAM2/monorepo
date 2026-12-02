"""체크리스트 기록 테이블 checklist_records 추가

로그인한 사용자의 체크리스트 기록(업종·신고 종류·조건·완료 항목)을 사용자당 1행으로 저장한다.
Notion 테이블 정의서 7·11장을 따른다. 만료 컬럼은 없고 사용자 삭제 때 CASCADE로 지워진다.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "checklist_records"


def upgrade() -> None:
    op.create_table(
        TABLE,
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("category_id", sa.Text(), nullable=False),
        sa.Column("report_type", sa.Text(), nullable=True),
        sa.Column("conditions", JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column("done", JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("user_id", name=f"pk_{TABLE}"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=f"fk_{TABLE}_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["category_id"], ["categories.id"], name=f"fk_{TABLE}_category_id_categories"
        ),
        sa.CheckConstraint(
            "report_type IS NULL OR report_type IN ('일반음식점', '휴게음식점', '제과점')",
            name=op.f(f"ck_{TABLE}_report_type"),
        ),
    )


def downgrade() -> None:
    op.drop_table(TABLE)
