"""좌표 보완(같은 지번의 원천 좌표). 주소·좌표는 모두 가짜 값이다."""

import ast
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from pyproj import Transformer

from ai_core.ingest import coord_fill, coords
from ai_core.ingest.coord_fill import LOT_MATCH, SOURCE, build_reference, fill_all, lot_key
from ai_core.ingest.coords import locate
from ai_core.ingest.licenses import STORE_COLUMNS
from ai_core.ingest.load import _store_rows

_TO_SOURCE = Transformer.from_crs("EPSG:4326", coords.SOURCE_CRS, always_xy=True)
P1 = _TO_SOURCE.transform(127.00, 37.55)
P2 = _TO_SOURCE.transform(127.01, 37.56)


def frame(rows: list[tuple]) -> pd.DataFrame:
    """(지번주소, x, y) 목록."""
    return pd.DataFrame(rows, columns=["lot_address", "x", "y"])


# ---------- 지번 키 ----------
@pytest.mark.parametrize(
    ("address", "key"),
    [
        ("서울특별시 가상구 가상동 12-3 가상빌딩 1층", "서울특별시가상구가상동|12-3"),
        ("서울특별시  가상구 가상동 12-0", "서울특별시가상구가상동|12"),
        ("서울특별시 가상구 가상동 12", "서울특별시가상구가상동|12"),
        ("서울특별시 가상구 가상동 산 5-1", "서울특별시가상구가상동|산5-1"),
        ("서울특별시 가상구 가상동1가 7", "서울특별시가상구가상동1가|7"),
        ("서울특별시 가상구 가상동 0", None),
        ("서울특별시 가상구 가상동 0-0 가상상가", None),
        ("서울특별시 가상구", None),
        (None, None),
    ],
)
def test_lot_key(address, key):
    assert lot_key(address) == key


def test_산_번지는_일반_번지와_다른_키():
    assert lot_key("서울특별시 가상구 가상동 산 5") != lot_key("서울특별시 가상구 가상동 5")


# ---------- 채우기 ----------
LOT = "서울특별시 가상구 가상동 10"


def test_같은_지번의_최빈_원천_좌표로_채운다():
    stores = frame([(LOT, *P1), (LOT + "-0 2층", *P1), (LOT, *P2), (LOT + " 3층", np.nan, np.nan)])
    filled, counts = fill_all({"general": stores})
    out = filled["general"]
    assert counts == {"general": 1}
    assert out.loc[3, ["x", "y"]].tolist() == pytest.approx([round(P1[0], 1), round(P1[1], 1)])
    assert out["location_source"].tolist() == [SOURCE, SOURCE, SOURCE, LOT_MATCH]


def test_원천_좌표가_있으면_그대로_둔다():
    stores = frame([(LOT, *P1), (LOT, *P1), (LOT, *P2)])
    (out,) = fill_all({"general": stores})[0].values()
    assert out[["x", "y"]].to_numpy() == pytest.approx(stores[["x", "y"]].to_numpy())


def test_다른_원천의_좌표도_기준으로_쓴다():
    filled, counts = fill_all(
        {"general": frame([(LOT, np.nan, np.nan)]), "rest": frame([(LOT, *P1)])}
    )
    assert counts == {"general": 1, "rest": 0}
    assert filled["general"]["location_source"].tolist() == [LOT_MATCH]


def test_쓸_수_없는_원천_좌표는_기준이_아니고_채울_대상이다():
    stores = frame([(LOT, 0.0, 0.0), (LOT, 10.0, 10.0), ("서울특별시 가상구 가상동 11", *P1)])
    assert build_reference({"general": stores}).index.tolist() == ["서울특별시가상구가상동|11"]
    stores.loc[3] = ["서울특별시 가상구 가상동 11", 10.0, 10.0]  # 서울 밖 → 채운다
    (out,) = fill_all({"general": stores})[0].values()
    assert out["location_source"].tolist() == [None, None, SOURCE, LOT_MATCH]


def test_채운_좌표는_다시_기준으로_쓰지_않고_다시_실행해도_같다():
    stores = frame([(LOT, *P1), (LOT, np.nan, np.nan)])
    once, _ = fill_all({"general": stores})
    # 원천 좌표가 있는 기록이 사라진 다음 실행: 채운 값이 남아 있어도 기준이 되지 않는다.
    again, counts = fill_all({"general": stores.iloc[[1]]})
    assert counts == {"general": 0}
    assert again["general"]["location_source"].tolist() == [None]
    # 같은 입력이면 같은 결과
    pd.testing.assert_frame_equal(once["general"], fill_all({"general": stores})[0]["general"])


def test_기준이_없으면_아무것도_채우지_않는다():
    out, counts = fill_all({"general": frame([(LOT, np.nan, np.nan)])})
    assert counts == {"general": 0}
    assert out["general"]["location_source"].tolist() == [None]


# ---------- 적재 ----------
def _clean_like(stores: pd.DataFrame) -> pd.DataFrame:
    base = {c: [None] * len(stores) for c in STORE_COLUMNS}
    base |= {"source": "general", "management_no": [str(i) for i in range(len(stores))]}
    return pd.concat([pd.DataFrame(base), stores.drop(columns="lot_address")], axis=1).assign(
        lot_address=stores["lot_address"]
    )


def test_적재_행에_좌표_출처를_넣는다():
    stores = _clean_like(frame([(LOT, *P1), (LOT, np.nan, np.nan), ("없는 주소", np.nan, np.nan)]))
    (out,) = fill_all({"general": stores})[0].values()
    rows = _store_rows(locate(out, None), run_id=None)
    assert [r["location_source"] for r in rows] == [SOURCE, LOT_MATCH, None]
    assert rows[1]["location"] is not None and rows[2]["location"] is None


def test_보완을_거치지_않으면_위치가_있는_매장은_원천_좌표다():
    stores = _clean_like(frame([(LOT, *P1), (LOT, np.nan, np.nan)]))
    rows = _store_rows(locate(stores, None), run_id=None)
    assert [r["location_source"] for r in rows] == [SOURCE, None]


def test_보고에는_건수만_있고_좌표는_없다():
    stores = frame([(LOT, *P1), (LOT, np.nan, np.nan)])
    _, counts = fill_all({"general": stores})
    text = json.dumps(counts)
    assert str(round(P1[0], 1)) not in text and str(round(P1[0])) not in text


# ---------- 생존 경로 ----------
def test_생존_라벨과_피처는_좌표_보완을_쓰지_않는다():
    """모델은 원천 좌표로 학습했다. 채운 좌표가 라벨·피처·자리 이력에 들어가면 안 된다."""
    survival = Path(coord_fill.__file__).parents[1] / "survival"
    for path in survival.glob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        names = {
            n.module if isinstance(n, ast.ImportFrom) else a.name
            for n in ast.walk(tree)
            if isinstance(n, ast.Import | ast.ImportFrom)
            for a in (n.names if isinstance(n, ast.Import) else [n])
        }
        assert not any("coord_fill" in (m or "") for m in names), path.name
