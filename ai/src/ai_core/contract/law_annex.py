"""대조한 별표 글이 지금 PDF와 맞는지 검사해 색인 자료를 만든다(SCRUM-233).

실행: `uv run python -m ai_core.contract.law_annex <PDF 폴더>`

별표는 줄·표 구조가 PDF 글자 추출로 보존되지 않아, 화면과 비교해 확인한 글을
`law_annex/<id>.txt`에 두고 `law_annexes.csv`의 검사로 PDF와 맞춘다.

- `이어짐`: 공백을 뺀 글이 PDF에서 뽑은 해당 구간(`sections`)과 똑같아야 한다.
- `글자수`: 표처럼 순서를 믿기 어려운 글. 공백과 칸 구분(`|`)을 뺀 글자의 종류별 개수가
  PDF 전체와 같아야 한다. 빠지거나 더해진 글자는 잡지만 자리가 바뀐 것은 잡지 못한다.
PDF 해시, 글 해시, 위 검사를 모두 통과해야 `대조 완료`다.
"""

import argparse
import csv
import hashlib
import json
import re
import sys
from collections import Counter
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from pypdf import PdfReader

from ai_core.contract.law_collect import DEFAULT_OUT, HERE, SOURCE, VERIFIED, check_manual

ANNEX_CSV = HERE / "law_annexes.csv"
ANNEX_DIR = HERE / "law_annex"


def _squash(text: str) -> str:
    return re.sub(r"\s+", "", text)


def pdf_lines(pages: list[str]) -> list[str]:
    """쪽 번호처럼 숫자만 있는 줄은 뺀다."""
    lines = [line.strip() for page in pages for line in page.split("\n")]
    return [line for line in lines if line and not re.fullmatch(r"\d{1,3}", line)]


def select_sections(lines: list[str], sections: str) -> list[str]:
    """`시작::끝;…` 정규식 구간. 빈 값이면 전체이고, 끝 줄은 넣지 않는다."""
    if not sections:
        return lines
    result: list[str] = []
    for section in sections.split(";"):
        first, last = section.split("::")
        start = next((i for i, line in enumerate(lines) if re.match(first, line)), None)
        if start is None:
            return []
        end = next((i for i in range(start + 1, len(lines)) if re.match(last, lines[i])), None)
        if end is None:
            return []
        result += lines[start:end]
    return result


def matches_pdf(text: str, pages: list[str], check: str, sections: str) -> bool:
    lines = pdf_lines(pages)
    if check == "이어짐":
        selected = select_sections(lines, sections)
        return bool(selected) and _squash(text) == _squash("".join(selected))
    if check == "글자수":
        return Counter(_squash(text).replace("|", "")) == Counter(_squash("".join(lines)))
    return False


def annex_row(entry: dict, text: str, pdf_sha256: str, pages: list[str]) -> dict:
    text_sha256 = hashlib.sha256(text.encode()).hexdigest()
    verified = (
        entry["pdf_sha256"] == pdf_sha256
        and entry["text_sha256"] == text_sha256
        and matches_pdf(text, pages, entry["check"], entry["sections"])
    )
    return {
        "kind": "annex",
        "name": entry["name"],
        "law_name": entry["law_name"],
        "articles": entry["articles"].split(";"),
        "text": text,
        "scope": entry["scope"],
        "caution": entry["caution"],
        "effective_date": entry["effective_date"],
        "source": SOURCE,
        "source_url": "https://www.law.go.kr/법령/" + _squash(entry["law_name"]),
        "status": VERIFIED if verified else "대조 전",
        "checked_on": entry["checked_on"] if verified else "",
        "reviewed_by": entry["reviewed_by"] if verified else "",
    }


def load_annexes(path: Path = ANNEX_CSV) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def build(folder: Path, checked_on: date) -> tuple[list[dict], list[dict], list[dict]]:
    rows = []
    for entry in load_annexes():
        path = folder / entry["file"]
        pages, pdf_sha256 = [], ""
        if path.exists():
            pages = [page.extract_text() or "" for page in PdfReader(path).pages]
            pdf_sha256 = hashlib.sha256(path.read_bytes()).hexdigest()
        text = (ANNEX_DIR / f"{entry['id']}.txt").read_text(encoding="utf-8")
        rows.append(annex_row(entry, text, pdf_sha256, pages))
    indexed, rejected = check_manual(rows, checked_on)
    return rows, indexed, rejected


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="대조한 별표 검사")
    parser.add_argument("pdf_dir", type=Path)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)
    today = datetime.now(ZoneInfo("Asia/Seoul")).date()
    rows, indexed, rejected = build(args.pdf_dir, today)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "annex_index.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in indexed), encoding="utf-8"
    )
    print(f"별표 {len(rows)} / 대조 완료 {len(indexed)} / 제외 {len(rejected)}")
    for row in rejected:
        print("  제외:", row["name"], row["reason"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
