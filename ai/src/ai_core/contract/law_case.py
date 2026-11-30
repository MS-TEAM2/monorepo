"""선별한 대법원 판례의 `판결요지`를 PDF에서 뽑는다(SCRUM-233, M5 R14).

실행: `uv run python -m ai_core.contract.law_case <PDF 폴더>`

- 전문의 사실관계는 개별 사건의 사정이라 일반 법리처럼 검색되지 않게 넣지 않는다.
- `law_cases.csv`의 해시(PDF·요지)가 같은 판례만 `대조 완료`가 되어 색인 대상에 들어간다.
- `caution`은 적용 범위의 주의다. 검색 결과를 쓸 때 요지와 함께 보여야 한다.
"""

import argparse
import csv
import hashlib
import json
import re
import sys
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from pypdf import PdfReader

from ai_core.contract.law_collect import DEFAULT_OUT, HERE, VERIFIED, check_manual

CASES_PATH = HERE / "law_cases.csv"
_HOLDING = re.compile(r"【\s*판결요지\s*】(.*?)【\s*(?:참조조문|참조판례|전문)\s*】", re.S)
_ITEM = re.compile(r"^(?:\[\d+\]|[가-하]\s*\.)\s")


def clean_holding(section: str) -> str:
    """줄 끝 공백이 남아 있어 줄을 그대로 이으면 띄어쓰기가 보존된다."""
    items: list[str] = []
    for raw in section.split("\n"):
        if not raw.strip():
            continue
        if not items or _ITEM.match(raw.lstrip()):
            items.append(raw.lstrip())
        else:
            items[-1] += raw
    cleaned = []
    for item in items:
        # 글자 추출에서 문장 부호와 괄호 앞뒤에 생기는 공백을 없앤다.
        item = re.sub(r"\s+", " ", item).strip()
        item = re.sub(r" (?=[.,)])", "", item)
        item = re.sub(r"(?<=\() ", "", item)
        cleaned.append(item)
    return "\n".join(cleaned)


def holding_of(full_text: str) -> str:
    match = _HOLDING.search(full_text)
    return clean_holding(match[1]) if match else ""


def case_rows(entries: list[dict], texts: dict[str, tuple[str, str]]) -> list[dict]:
    """`texts`는 파일 이름 → (PDF 해시, 전체 글)."""
    rows = []
    for entry in entries:
        pdf_sha256, full = texts.get(entry["file"], ("", ""))
        holding = holding_of(full)
        text_sha256 = hashlib.sha256(holding.encode()).hexdigest() if holding else ""
        matches = (
            bool(holding)
            and entry["pdf_sha256"] == pdf_sha256
            and entry["text_sha256"] == text_sha256
        )
        rows.append(
            {
                "kind": "case_law",
                "name": entry["name"],
                "text": holding,
                "caution": entry["caution"],
                "articles": entry["articles"].split(";"),
                "effective_date": entry["decided_on"],
                "source": entry["source"],
                "source_url": entry["source_url"],
                "pdf_sha256": pdf_sha256,
                "text_sha256": text_sha256,
                "status": VERIFIED if matches else "대조 전",
                "checked_on": entry["checked_on"] if matches else "",
                "reviewed_by": entry["reviewed_by"] if matches else "",
            }
        )
    return rows


def load_cases(path: Path = CASES_PATH) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def read_texts(folder: Path, names: list[str]) -> dict[str, tuple[str, str]]:
    texts = {}
    for name in names:
        path = folder / name
        if path.exists():
            full = "\n".join(page.extract_text() or "" for page in PdfReader(path).pages)
            texts[name] = (hashlib.sha256(path.read_bytes()).hexdigest(), full)
    return texts


def build(folder: Path, checked_on: date) -> tuple[list[dict], list[dict], list[dict]]:
    entries = load_cases()
    rows = case_rows(entries, read_texts(folder, [e["file"] for e in entries]))
    indexed, rejected = check_manual(rows, checked_on)
    return rows, indexed, rejected


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="판례 판결요지 추출")
    parser.add_argument("pdf_dir", type=Path)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)
    today = datetime.now(ZoneInfo("Asia/Seoul")).date()
    rows, indexed, rejected = build(args.pdf_dir, today)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, records in (("case_candidates", rows), ("case_index", indexed)):
        (args.out / f"{name}.jsonl").write_text(
            "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in records), encoding="utf-8"
        )
    print(f"판례 {len(rows)} / 대조 완료 {len(indexed)} / 제외 {len(rejected)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
