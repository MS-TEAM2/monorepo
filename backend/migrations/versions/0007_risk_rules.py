"""위험 규칙 R01–R08 기준 데이터

계약서 분석(SCRUM-226)이 찾은 위험 특약은 contract_findings.rule_id로 이 행을 참조한다. 이름과
기본 심각도는 ai_core/contract/risk.py의 RULES(SCRUM-227 기준)와 같다. 심각도는 법률 검토 때
확정하는 임시 기준이고, 둘이 같은지는 tests/contracts/test_risk_rules.py가 확인한다.
법령은 원문 대조 전이라 연결하지 않는다(law_article_id NULL). Notion 테이블 정의서 8장 risk_rules.

Revision ID: 0007
Revises: 0006
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# 마이그레이션은 머지 뒤 고치지 않으므로 ai_core를 불러오지 않고 값을 그대로 적는다.
RULES = (
    ("R01", "중도해지 불가·위약금", "high"),
    ("R02", "원상복구 범위", "high"),
    ("R03", "월세 인상", "high"),
    ("R04", "관리비 불명확·임의 조정", "medium"),
    ("R05", "권리금 회수 제한", "high"),
    ("R06", "계약갱신 요구 제한", "high"),
    ("R07", "수선비 전가·수선 책임 면제", "medium"),
    ("R08", "업종·시설 제한·인허가 책임", "medium"),
)

risk_rules = sa.table(
    "risk_rules",
    sa.column("id", sa.Text()),
    sa.column("title", sa.Text()),
    sa.column("default_severity", sa.Text()),
    sa.column("law_article_id", sa.Text()),
    sa.column("is_active", sa.Boolean()),
)


def upgrade() -> None:
    op.bulk_insert(
        risk_rules,
        [
            {
                "id": rule_id,
                "title": title,
                "default_severity": severity,
                "law_article_id": None,
                "is_active": True,
            }
            for rule_id, title, severity in RULES
        ],
    )


def downgrade() -> None:
    # 이 규칙을 참조하는 위험 특약이 남아 있으면 외래 키 때문에 실패한다. 결과를 지우지 않는다.
    op.execute(risk_rules.delete().where(risk_rules.c.id.in_([rule[0] for rule in RULES])))
