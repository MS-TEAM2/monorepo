"""매장 좌표 출처: stores.location_source 추가

인허가 원천에 좌표가 없는 매장을 같은 지번 기록의 원천 좌표로 채운다(SCRUM-363). 채운 좌표는
지도·반경 집계에만 쓰고 생존모델의 자리 이력에는 쓰지 않으므로 출처를 구분한다.
Notion 테이블 정의서 5장 `stores`를 따른다.

- `location_source`: source(원천), lot_match(같은 지번), sbiz(상가정보, 예정). 좌표가 없으면 NULL.
- 이미 있는 좌표는 모두 원천 좌표라 `source`로 채운다.

열을 더하기만 하므로 이전 코드도 새 스키마로 동작한다. 이전 수집 코드가 넣는 행은 NULL이며,
자리 이력은 NULL도 원천 좌표로 본다.
되돌리면 이전 스키마에서는 출처를 구분할 수 없으므로 채운 좌표(source가 아닌 값)를 지운다.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("stores", sa.Column("location_source", sa.Text(), nullable=True))
    op.create_check_constraint(
        op.f("ck_stores_location_source"),
        "stores",
        "location_source IN ('source', 'lot_match', 'sbiz')",
    )
    op.execute("UPDATE stores SET location_source = 'source' WHERE location IS NOT NULL")


def downgrade() -> None:
    op.execute(
        "UPDATE stores SET location = NULL, dong_code = NULL "
        "WHERE location_source IS NOT NULL AND location_source <> 'source'"
    )
    op.drop_constraint(op.f("ck_stores_location_source"), "stores", type_="check")
    op.drop_column("stores", "location_source")
