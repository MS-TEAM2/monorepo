"""계약서 직접 작성: contracts.source 추가, 업로드 전용 컬럼 NULL 허용

파일 없이 조건만 입력해 만드는 계약(A41, SCRUM-340)을 담는다. Notion 테이블 정의서 8장을 따른다.

- `source`: upload(A15) 또는 manual(A41). 이미 있는 계약은 모두 업로드라 기본값이 upload다.
- `page_count`, `consent_version`, `consented_at`: 직접 작성 계약에는 없어 NULL을 허용한다.
  업로드 계약은 CHECK `source_fields`가 여전히 값을 요구한다.

열을 더하고 NULL을 허용하기만 하므로 이전 코드도 새 스키마로 동작한다.
되돌리면 이전 스키마에 담을 수 없는 직접 작성 계약을 지운다(조건·계산은 CASCADE로 함께 지워진다).

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UPLOAD_COLUMNS = (
    ("page_count", sa.SmallInteger()),
    ("consent_version", sa.Text()),
    ("consented_at", sa.DateTime(timezone=True)),
)


def upgrade() -> None:
    op.add_column(
        "contracts",
        sa.Column("source", sa.Text(), server_default=sa.text("'upload'"), nullable=False),
    )
    for name, type_ in UPLOAD_COLUMNS:
        op.alter_column("contracts", name, existing_type=type_, nullable=True)
    op.create_check_constraint(
        op.f("ck_contracts_source"), "contracts", "source IN ('upload', 'manual')"
    )
    op.create_check_constraint(
        op.f("ck_contracts_source_fields"),
        "contracts",
        "(source = 'upload' AND page_count IS NOT NULL AND consent_version IS NOT NULL "
        "AND consented_at IS NOT NULL) OR (source = 'manual' AND page_count IS NULL)",
    )


def downgrade() -> None:
    op.execute("DELETE FROM contracts WHERE source = 'manual'")
    op.drop_constraint(op.f("ck_contracts_source_fields"), "contracts", type_="check")
    op.drop_constraint(op.f("ck_contracts_source"), "contracts", type_="check")
    for name, type_ in UPLOAD_COLUMNS:
        op.alter_column("contracts", name, existing_type=type_, nullable=False)
    op.drop_column("contracts", "source")
