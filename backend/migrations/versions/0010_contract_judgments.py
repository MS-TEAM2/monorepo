"""계약서 특약 판정: contracts.judgments 추가

특약별 판정(괜찮음·확인 필요·주의)과 법령 근거를 한 JSONB 열에 `{ status, items }` 로 저장한다.
Notion 테이블 정의서 8·11장을 따른다(SCRUM-268). 이미 있는 계약은 판정을 실행하지 않았으므로
NULL이다. 열만 더하므로 이전 코드도 새 스키마로 동작한다.

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("contracts", sa.Column("judgments", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("contracts", "judgments")
