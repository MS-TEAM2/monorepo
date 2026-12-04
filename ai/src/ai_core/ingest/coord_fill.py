"""인허가 좌표 누락 보완: 같은 지번 기록의 원천 좌표로 채운다. 기준: 기획서 S02(2026-12-04 변경),
데이터 전처리 4장, SCRUM-363.

- 원천 좌표가 없는 기록에, 같은 지번(번지까지)을 쓰는 **원천 좌표가 있는** 인허가 기록의 최빈 좌표를
  넣는다. 인허가 3종을 합친 기준표를 쓴다(일반·휴게가 같은 건물을 함께 쓴다).
- 원천 좌표가 있으면 그대로 둔다. 채운 좌표는 다시 기준표에 넣지 않는다.
- 결과에 `location_source`를 붙인다: 원천 좌표 `source`, 채운 좌표 `lot_match`, 없으면 None.
- **DB 적재 경로에서만 쓴다.** 생존 라벨·피처는 원천 좌표로 학습했으므로 이 단계를 거치지 않는다.
  서버의 자리 이력도 `source`만 센다(SCRUM-362).

2026-11-30 파일 사전 측정: 좌표 있는 기록을 5겹으로 가리고 다시 채우면 10m 안 100%(중앙값 0m).
원천 좌표가 지번에서 만들어지기 때문이다.
"""

import re
from collections.abc import Mapping

import numpy as np
import pandas as pd

from ai_core.ingest.coords import valid_source_xy

SOURCE = "source"
LOT_MATCH = "lot_match"

# 시·구·법정동(또는 ~가·~로) 다음의 번지. `산`은 따로 구분한다. 뒤의 건물명·층·호는 버린다.
_LOT = re.compile(r"^(서울특별시\s+\S+구\s+\S+?(?:동|가|로)\d*(?:가)?)\s+(산\s*)?(\d+)(?:-(\d+))?")


def lot_key(address) -> str | None:
    """지번주소를 번지까지의 키로. `1013-0`은 `1013`과 같다. 본번이 0이거나 못 읽으면 None."""
    if not isinstance(address, str):
        return None
    m = _LOT.match(re.sub(r"\s+", " ", address.strip()))
    if not m:
        return None
    main, sub = int(m.group(3)), int(m.group(4) or 0)
    if main == 0:  # 원천의 `0`, `0-0`은 잘못 적힌 지번이다
        return None
    dong = m.group(1).replace(" ", "")
    return f"{dong}|{'산' if m.group(2) else ''}{main}" + (f"-{sub}" if sub else "")


def build_reference(frames: Mapping[str, pd.DataFrame]) -> pd.DataFrame:
    """지번 키별 최빈 원천 좌표(0.1m 반올림). 동률이면 x, y가 작은 쪽. 열: x, y."""
    parts = []
    for frame in frames.values():
        valid = valid_source_xy(frame["x"], frame["y"])
        part = pd.DataFrame(
            {
                "key": frame.loc[valid, "lot_address"].map(lot_key),
                "x": pd.to_numeric(frame.loc[valid, "x"]).round(1),
                "y": pd.to_numeric(frame.loc[valid, "y"]).round(1),
            }
        )
        parts.append(part.dropna(subset=["key"]))
    if not parts:
        return pd.DataFrame(columns=["x", "y"], dtype=float)
    ref = pd.concat(parts, ignore_index=True)
    counts = ref.groupby(["key", "x", "y"]).size().rename("n").reset_index()
    counts = counts.sort_values(["key", "n", "x", "y"], ascending=[True, False, True, True])
    return counts.drop_duplicates("key").set_index("key")[["x", "y"]]


def fill_missing(stores: pd.DataFrame, reference: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    """원천 좌표가 없거나 쓸 수 없는 기록만 채운 복사본과 채운 건수."""
    out = stores.copy()
    valid = valid_source_xy(out["x"], out["y"])
    keys = out["lot_address"].map(lot_key)
    found = keys.map(reference["x"]).notna() if len(reference) else pd.Series(False, out.index)
    fill = ~valid & found.to_numpy()
    out["x"] = pd.to_numeric(out["x"], errors="coerce").astype(float)
    out["y"] = pd.to_numeric(out["y"], errors="coerce").astype(float)
    out.loc[fill, "x"] = keys[fill].map(reference["x"]).astype(float)
    out.loc[fill, "y"] = keys[fill].map(reference["y"]).astype(float)
    source = np.full(len(out), None, dtype=object)
    source[valid] = SOURCE
    source[fill] = LOT_MATCH
    out["location_source"] = pd.Series(source, index=out.index, dtype=object)
    return out, int(fill.sum())


def fill_all(
    frames: Mapping[str, pd.DataFrame],
) -> tuple[dict[str, pd.DataFrame], dict[str, int]]:
    """받은 원천들을 합친 기준표로 각각 채운다. 원천 이름별 결과와 채운 건수."""
    reference = build_reference(frames)
    filled, counts = {}, {}
    for name, frame in frames.items():
        filled[name], counts[name] = fill_missing(frame, reference)
    return filled, counts
