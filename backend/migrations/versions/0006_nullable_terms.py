"""약관 미동의 가입: users.terms_version·terms_agreed_at, login_attempts.terms_version NULL 허용

신규 가입자는 로그인 직후에 동의하므로 동의 전에는 NULL이다. Notion 테이블 정의서 7장을 따른다.

Revision ID: 0006
Revises: 0005
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = (
    ("users", "terms_version", sa.Text()),
    ("users", "terms_agreed_at", sa.DateTime(timezone=True)),
    ("login_attempts", "terms_version", sa.Text()),
)


def upgrade() -> None:
    for table, column, column_type in COLUMNS:
        op.alter_column(table, column, existing_type=column_type, nullable=True)


def downgrade() -> None:
    # 로그인 요청은 10분짜리 임시 자료라 지운다. 진행 중이던 로그인은 다시 시작해야 한다.
    op.execute("DELETE FROM login_attempts WHERE terms_version IS NULL")
    # 미동의 사용자가 있으면 여기서 실패하고 전체가 되돌아간다. 계정을 자동으로 지우거나
    # 동의 값을 지어내지 않으므로 사람이 확인해 처리한다.
    for table, column, column_type in COLUMNS:
        op.alter_column(table, column, existing_type=column_type, nullable=False)
