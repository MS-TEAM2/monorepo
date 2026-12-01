"""색인할 조문이 현행 본문인지 Open API 결과로 확인한다(SCRUM-233).

법령 PDF에는 아직 시행 전인 개정이 `[시행일]` 표기 없이 반영돼 있을 수 있다. 2026-12-01에
건축법 79조·80조가 그랬다. 그래서 색인에 넣는 모든 조문을 `law_collect.py`가 받은 현행 본문
(`articles.jsonl`)과 비교한다.

- 허용하는 표기 차이: 공백·줄바꿈의 모양, 큰따옴표 모양, 가운뎃점, `>`·`,` 앞의 날짜 마침표.
- 띄어쓰기는 `<개정 …>` 같은 표시를 빼고 비교한다. `SPACING_EXCEPTIONS`에 적은 곳만 다를 수 있다.
- PDF를 쓸 수 없는 조문은 `law_api_override.csv`에 적고 API 본문을 쓴다. 본문 해시가 기록과
  같아야 하고, `expires_on`이 지나면 다시 확인할 때까지 색인 파일을 만들지 않는다.
"""

import csv
import json
import re
from datetime import date, timedelta
from pathlib import Path

from ai_core.contract.law_collect import HERE, VERIFIED
from ai_core.contract.law_pdf import text_hash

OVERRIDE_PATH = HERE / "law_api_override.csv"
MAX_AGE = timedelta(days=7)  # 이보다 오래된 API 결과로는 현행이라고 보지 않는다
_CHARS = str.maketrans({"“": '"', "”": '"', "·": "ㆍ", "・": "ㆍ"})
_TAG = re.compile(r"<[^<>]*>|\[[^\[\]]*\]")
# (법령명, 조): {(앞 세 글자, 뒤 세 글자)}. API 본문에서 두 항목이 붙어 있어 PDF를 따른다.
SPACING_EXCEPTIONS = {("건축법 시행령", "14조"): {("시설군", "자동차")}}


class CurrencyError(Exception):
    """색인할 본문이 현행인지 확인할 수 없다."""


def _cells(text: str) -> list[tuple[str, bool]]:
    """(글자, 앞에 공백이 있는지). 날짜 뒤 마침표처럼 표기만 다른 것은 뺀다."""
    cells: list[tuple[str, bool]] = []
    gap = False
    for char in text.translate(_CHARS):
        if char.isspace():
            gap = True
            continue
        if char in ",>" and len(cells) > 1 and cells[-1][0] == "." and cells[-2][0].isdigit():
            gap = cells.pop()[1] or gap
        cells.append((char, gap))
        gap = False
    return cells


def differences(pdf_text: str, api_text: str) -> tuple[bool, set[tuple[str, str]]]:
    """(글자가 같은지, 띄어쓰기가 다른 곳). 글자가 다르면 띄어쓰기는 보지 않는다."""
    left, right = _cells(pdf_text), _cells(api_text)
    flat = "".join(char for char, _ in left)
    if flat != "".join(char for char, _ in right):
        return False, set()
    ignored: set[int] = set()
    for match in _TAG.finditer(flat):
        # 표시 안, 그리고 표시 바로 앞뒤의 공백은 두 자료의 적는 방식이 다르다.
        ignored.update(range(match.start(), match.end() + 1))
    spacing = {
        (flat[max(0, i - 3) : i], flat[i : i + 3])
        for i in range(1, len(flat))
        if i not in ignored and left[i][1] != right[i][1]
    }
    return True, spacing


def load_api(path: Path) -> dict[tuple[str, str], dict]:
    rows = [json.loads(line) for line in path.read_text("utf-8").splitlines() if line]
    return {(r["law_name"], r["article"]): r for r in rows if r.get("kind") == "statute"}


def load_overrides(path: Path = OVERRIDE_PATH) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _fresh(row: dict, today: date) -> bool:
    try:
        checked = date.fromisoformat(row.get("checked_on") or "")
    except ValueError:
        return False
    return today - MAX_AGE <= checked <= today


def current_rows(
    wanted: list[tuple[str, str]],
    candidates: list[dict],
    api: dict[tuple[str, str], dict],
    overrides: list[dict],
    today: date,
    spacing_exceptions: dict = SPACING_EXCEPTIONS,
) -> list[dict]:
    """색인할 조문의 행. 하나라도 현행인지 확인하지 못하면 CurrencyError."""
    rows = {(r["law_name"], r["article"]): r for r in candidates}
    replaced = {(r["law_name"], r["article"]): r for r in overrides}
    problems = [f"색인 대상이 아닌 대체 기록: {k[0]} {k[1]}" for k in set(replaced) - set(wanted)]
    result = []
    for key in sorted(wanted):
        name = f"{key[0]} {key[1]}"
        current, row = api.get(key), rows.get(key)
        if current is None or not _fresh(current, today):
            problems.append(f"{name}: 최근 API 결과가 없음")
            continue
        override = replaced.get(key)
        if override:
            if override["text_sha256"] != text_hash(current["text"]):
                problems.append(f"{name}: API 본문이 대체 기록과 다름")
            elif today > date.fromisoformat(override["expires_on"]):
                problems.append(f"{name}: 대체 기록의 기한이 지남")
            else:
                result.append(
                    {
                        "law_name": key[0],
                        "article": key[1],
                        "title": current["title"],
                        "text": current["text"],
                        "status": VERIFIED,
                        "effective_date": current["law_effective_date"],
                        "source_url": current["source_url"],
                        "checked_on": override["checked_on"],
                    }
                )
            continue
        if row is None or row.get("status") != VERIFIED:
            problems.append(f"{name}: 대조하지 않았거나 없는 조문")
            continue
        same, spacing = differences(row["text"], current["text"])
        if not same:
            problems.append(f"{name}: 본문이 API 현행본과 다름")
        elif spacing - spacing_exceptions.get(key, set()):
            problems.append(f"{name}: 띄어쓰기가 API 현행본과 다름")
        elif row["effective_date"] != current["law_effective_date"]:
            problems.append(f"{name}: 법령 시행일이 API 현행본과 다름")
        else:
            result.append(row)
    if problems:
        raise CurrencyError(f"현행 확인 실패 {len(problems)}건: {sorted(problems)[:10]}")
    return result
