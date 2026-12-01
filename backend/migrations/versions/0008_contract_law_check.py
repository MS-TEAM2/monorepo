"""계약서 법령 확인: contracts.law_check_status, contract_additional_checks 추가

R01–R08 밖의 추가 확인 항목은 rule_id가 없어 contract_findings와 나눠 저장한다. Notion 테이블
정의서 8·11장을 따른다. 이미 있는 계약은 법령 확인을 실행하지 않았으므로 NULL이다.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "contract_additional_checks"


def upgrade() -> None:
    op.add_column("contracts", sa.Column("law_check_status", sa.Text(), nullable=True))
    op.create_check_constraint(
        op.f("ck_contracts_law_check_status"),
        "contracts",
        "law_check_status IN ('ok', 'failed')",
    )
    op.create_table(
        TABLE,
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("contract_id", sa.Uuid(), nullable=False),
        sa.Column("page_no", sa.SmallInteger(), nullable=False),
        sa.Column("line_no", sa.SmallInteger(), nullable=False),
        sa.Column("evidence_text", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("check_points", JSONB(), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("laws", JSONB(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=f"pk_{TABLE}"),
        sa.ForeignKeyConstraint(
            ["contract_id"],
            ["contracts.id"],
            name=f"fk_{TABLE}_contract_id_contracts",
            ondelete="CASCADE",
        ),
    )
    op.create_index(f"ix_{TABLE}_contract_id", TABLE, ["contract_id"])


def downgrade() -> None:
    op.drop_table(TABLE)
    op.drop_constraint(op.f("ck_contracts_law_check_status"), "contracts", type_="check")
    op.drop_column("contracts", "law_check_status")
