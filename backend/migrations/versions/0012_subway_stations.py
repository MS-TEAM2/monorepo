"""지하철역 좌표: subway_stations 추가, ingest_runs.dataset에 subway_stations 허용

매장 정보 창의 가장 가까운 지하철역(A42, SCRUM-364)에 쓴다. Notion 테이블 정의서 5·9장을 따른다.
원천은 서울 열린데이터광장 역사마스터(`subwayStationMaster`)이고 노선마다 한 행이다.

테이블을 더하고 CHECK 허용값을 넓히기만 하므로 이전 코드도 새 스키마로 동작한다.
되돌리면 역 자료와 그 수집 이력을 지운다.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DATASETS = (
    "'stores_general', 'stores_rest', 'stores_bakery', "
    "'region_population', 'region_store_stats', 'region_sales', 'food_safe_stats'"
)


class Geometry(sa.types.UserDefinedType):
    # 머지된 리비전이 앱 코드 변경에 흔들리지 않도록 여기에 따로 둔다.
    cache_ok = True

    def __init__(self, shape: str):
        self.shape = shape

    def get_col_spec(self, **kw) -> str:
        return f"geometry({self.shape},4326)"


def _replace_dataset_check(datasets: str) -> None:
    op.drop_constraint(op.f("ck_ingest_runs_dataset"), "ingest_runs", type_="check")
    op.create_check_constraint(
        op.f("ck_ingest_runs_dataset"), "ingest_runs", f"dataset IN ({datasets})"
    )


def upgrade() -> None:
    _replace_dataset_check(f"{DATASETS}, 'subway_stations'")
    op.create_table(
        "subway_stations",
        sa.Column("station_id", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("line", sa.Text(), nullable=False),
        sa.Column("location", Geometry("Point"), nullable=False),
        sa.Column("ingest_run_id", sa.Uuid(), nullable=False),
        sa.PrimaryKeyConstraint("station_id", name="pk_subway_stations"),
        sa.ForeignKeyConstraint(
            ["ingest_run_id"],
            ["ingest_runs.id"],
            name="fk_subway_stations_ingest_run_id_ingest_runs",
        ),
    )
    op.create_index(
        "ix_subway_stations_location", "subway_stations", ["location"], postgresql_using="gist"
    )


def downgrade() -> None:
    op.drop_index("ix_subway_stations_location", table_name="subway_stations")
    op.drop_table("subway_stations")
    op.execute("DELETE FROM ingest_runs WHERE dataset = 'subway_stations'")
    _replace_dataset_check(DATASETS)
