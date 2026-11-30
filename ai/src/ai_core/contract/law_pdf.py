"""국가법령정보센터에서 내려받은 법령 PDF를 조문 단위로 뽑아 검사한다(SCRUM-233, M5 R14).

실행: `uv run python -m ai_core.contract.law_pdf <PDF 폴더>`

- `law_targets.csv`의 법령마다 PDF 하나를 찾아 본칙의 모든 조문을 뽑는다. 색인할 범위는 따로 정한다.
- 검사를 통과한 조문도 `대조 전`이다. `law_pdf_review.csv`에 PDF와 추출 본문의 해시가
  같이 적힌 조문만 `대조 완료`가 되어 색인 대상에 들어간다. PDF나 추출 결과가 바뀌면 다시 대조한다.
- PDF에는 조문별 시행일이 없다. 확인일 이후의 `[시행일]` 표기가 붙은 예정본은 뺀다.
  부칙의 적용례(어느 계약부터 적용하는지)는 담지 않는다.
- PDF에는 줄이 바뀐 곳의 띄어쓰기가 남지 않는다. 다른 줄의 표기를 근거로 정하고,
  근거가 없어 붙인 곳의 수를 `spacing_unresolved`에 남긴다.
  대조한 법령은 이은 곳의 판단을 모두 `law_pdf_spacing.csv`에 고정해, 근거가 달라져도
  대조한 본문이 바뀌지 않게 한다. `basis`가 `보정`인 줄은 대조하며 바로잡은 것이다.
  PDF에 없는 정보라 이 판단은 원문 확인이 아니라 맞춤법에 따른 것이다.
"""

import argparse
import csv
import hashlib
import json
import logging
import re
import sys
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from pypdf import PdfReader

from ai_core.contract.law_collect import (
    DEFAULT_OUT,
    HERE,
    SOURCE,
    VERIFIED,
    Target,
    article_label,
    check_manual,
    load_targets,
)

UNREVIEWED = "대조 전"
REVIEW_PATH = HERE / "law_pdf_review.csv"
SPACING_PATH = HERE / "law_pdf_spacing.csv"

_DATE = r"(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\."
_PAGE_HEADER = re.compile(r"^\s*법제처\s+\d+\s+국가법령정보센터\s*$")
_LAW_HEADER = re.compile(rf"\[시행\s+{_DATE}\]\s*\[(?:법률|대통령령)\s+제(\d+)호")
_SUPPLEMENT = re.compile(r"^\s*부\s*칙\s*(<|\(|$)")
# 줄 첫머리의 `제3조 또는` 같은 인용은 괄호나 `삭제`가 이어지지 않는다.
_ARTICLE = re.compile(r"^제(\d+)조(?:의(\d+))?(?=\(|\[| 삭제)")
# `항`은 민법의 `관` 아래 제목(`제1항 협의상 파양`)이다.
_CHAPTER = re.compile(r"^제\d+(?:편|장|절|관|항)(?:의\d+)?(?:\s+(?!및|또는|내지)|$)")
_NOTE = re.compile(
    r"^\[(전문개정|본조신설|제목개정|제\d+조(의\d+)?에서 이동|종전 |시행일|단순위헌|"
    r"헌법불합치|한정위헌|\d{4})"
)
_FUTURE = re.compile(rf"^\[시행일\s*:\s*{_DATE}\]\s*제(\d+)조(?:의(\d+))?$")
_COURT = re.compile(r"위헌|헌법불합치|\d{4}헌")
# 다른 번호로 옮겨 간 조문은 번호만 한 줄에 남고 이동 참고가 뒤따른다.
_BARE_ARTICLE = re.compile(r"^제(\d+)조(?:의(\d+))?$")
_PARAGRAPH = re.compile(r"^[①-⑳㉑-㉟]")
# `1.「은행법」`처럼 붙어 있기도 하다. 줄이 넘어간 날짜(`7. 31.`, `29.>`)는 호가 아니다.
_ITEM = re.compile(r"^\d{1,2}(의\d+)?\.(?:\s+(?!\d)|(?=「))")
_SUBITEM = "가나다라마바사아자차카타파하"
# 목 아래 단계 `1)`, `(1)`
_DETAIL = re.compile(r"^(?:\d{1,2}\)|\(\d{1,2}\))\s")


def _squash(text: str) -> str:
    return re.sub(r"\s+", "", text)


def _day(year: str, month: str, day: str) -> date | None:
    try:
        return date(int(year), int(month), int(day))
    except ValueError:
        return None


@dataclass
class Document:
    name: str
    effective: date | None
    promulgation_no: str
    body: list[tuple[int, str]]  # (쪽, 줄). 부칙 앞까지


def parse_document(pages: list[str]) -> Document | None:
    """머리말을 떼고 법령명·시행일·본칙 줄을 나눈다. 법령 PDF가 아니면 None."""
    lines: list[tuple[int, str]] = []
    name = ""
    for page_no, page in enumerate(pages, 1):
        rows = page.split("\n")
        # 글자 설정에 따라 머리말의 끝 글자 `터`가 다음 줄로 넘어간다.
        if len(rows) > 1 and rows[1].strip() == "터":
            rows = [rows[0].rstrip() + "터", *rows[2:]]
        if rows and _PAGE_HEADER.match(rows[0]):
            # 머리말 다음 줄은 쪽마다 되풀이되는 법령명이다.
            if len(rows) > 1:
                name = name or rows[1].strip()
                rows = rows[2:] if rows[1].strip() == name else rows[1:]
        lines += [(page_no, row.strip()) for row in rows if row.strip()]
    header = next((m for _, line in lines if (m := _LAW_HEADER.search(line))), None)
    if not name or header is None:
        return None
    end = next((i for i, (_, line) in enumerate(lines) if _SUPPLEMENT.match(line)), len(lines))
    return Document(name, _day(*header.groups()[:3]), header[4], lines[:end])


def _heading_end(lines: list[tuple[int, str]], index: int) -> int | None:
    """index 에서 장·절 제목이 시작하면 다음 조문의 위치를, 아니면 None을 돌려준다.

    제목은 다른 제목이나 조문 앞에 온다. `<개정 …>`이 다음 줄로 넘어갈 수 있다.
    `제3장의 규정을 준용한다.`처럼 문장으로 끝나는 줄은 본문의 인용이다.
    """
    open_angle = False
    for position in range(index, len(lines)):
        line = lines[position][1]
        if not open_angle:
            if _ARTICLE.match(line):
                return position if position > index else None
            title = line.split("<")[0].rstrip()
            if not (_CHAPTER.match(line) and len(line) < 60) or title.endswith("."):
                return None
        if "<" in line or ">" in line:
            open_angle = line.rfind("<") > line.rfind(">")
    return len(lines)


def split_articles(lines: list[tuple[int, str]]) -> list[dict]:
    blocks: list[dict] = []
    current = None
    skip_until = 0
    for index, (page, line) in enumerate(lines):
        if index < skip_until:
            continue
        start = _ARTICLE.match(line)
        following = lines[index + 1][1] if index + 1 < len(lines) else ""
        if not start and following.startswith(("[종전 ", "[제")) and "이동" in following:
            start = _BARE_ARTICLE.match(line)
        if start:
            current = {"key": (int(start[1]), int(start[2] or 0)), "pages": [page], "lines": []}
            blocks.append(current)
        elif (end := _heading_end(lines, index)) is not None:
            current, skip_until = None, end
            continue
        if current is None:
            continue
        current["lines"].append(line)
        if page not in current["pages"]:
            current["pages"].append(page)
    return blocks


def split_notes(lines: list[str]) -> tuple[list[str], list[str]]:
    """(본문 줄, 개정 이력·시행일 같은 대괄호 참고 줄). 참고는 여러 줄일 수 있다."""
    body, notes = [], []
    open_note = None
    for line in lines:
        if open_note is not None:
            open_note += " " + line
        elif _NOTE.match(line):
            open_note = line
        else:
            body.append(line)
            continue
        # `[시행일: …] 제N조`는 대괄호 뒤에 조문 번호가 붙는다.
        if "]" in open_note:
            notes.append(open_note)
            open_note = None
    if open_note is not None:
        notes.append(open_note)
    return body, notes


class Spacing:
    """줄이 바뀐 곳을 붙일지 띄울지 정한다. 근거는 줄 안에 이어서 나온 표기다."""

    def __init__(self, lines: Iterable[str], fixes: dict[tuple[str, str], bool] | None = None):
        self.fixes = fixes or {}  # (앞 단어, 뒤 단어) → 띄울지
        self.words: Counter = Counter()
        self.pairs: Counter = Counter()
        for line in lines:
            # 줄의 첫 단어와 끝 단어는 잘렸을 수 있어 근거에서 뺀다.
            tokens = line.split()
            self.words.update(tokens[1:-1])
            self.pairs.update(zip(tokens, tokens[1:], strict=False))

    def join(self, left: str, right: str) -> tuple[str, bool]:
        """(이은 글, 근거 없이 붙였는지)"""
        last, first = left.split()[-1], right.split()[0]
        if (last, first) in self.fixes:
            return (f"{left} {right}" if self.fixes[last, first] else left + right), False
        joined = self.words[last + first]
        apart = self.pairs[(last, first)]
        if joined > apart:
            return left + right, False
        if apart > joined:
            return f"{left} {right}", False
        if right.startswith("<") or last.endswith((".", ",", ">")):
            return f"{left} {right}", False
        if self.words[last] and self.words[first]:
            return f"{left} {right}", False
        return left + right, True


def join_lines(lines: list[str], spacing: Spacing) -> tuple[str, int]:
    """항·호·목이 시작하는 줄만 줄바꿈으로 남기고 나머지는 잇는다."""
    result: list[str] = []
    unresolved = 0
    next_subitem = 0
    for line in lines:
        subitem = len(line) > 2 and line[1:3] == ". " and line[0] in _SUBITEM
        # `한다.`가 잘려 `다. `로 시작하는 줄을 목으로 보지 않게 순서를 확인한다.
        if subitem and _SUBITEM.index(line[0]) not in (0, next_subitem):
            subitem = False
        if subitem:
            next_subitem = _SUBITEM.index(line[0]) + 1
        starts = _PARAGRAPH.match(line) or _ITEM.match(line) or _DETAIL.match(line)
        if not result or subitem or starts:
            result.append(line)
            continue
        result[-1], guessed = spacing.join(result[-1], line)
        unresolved += guessed
    return "\n".join(result), unresolved


def check_pdf_law(
    target: Target, doc: Document, spacing: Spacing, checked_on: date
) -> tuple[list[dict], list[dict]]:
    """(검사를 통과한 조문, 탈락). 통과해도 대조 전이다."""
    law_reason = None
    if _squash(doc.name) != _squash(target.law_name):
        law_reason = "법령명 불일치"
    elif doc.effective is None:
        law_reason = "법령 시행일 없음·형식 오류"
    elif doc.effective > checked_on:
        law_reason = "법령 시행일이 확인일 이후"

    rows: list[tuple[tuple[int, int], dict]] = []
    rejected: list[dict] = []

    def reject(key: tuple[int, int], reason: str) -> None:
        rejected.append(
            {"law_name": target.law_name, "article": article_label(*key), "reason": reason}
        )

    previous = (0, 0)
    for block in split_articles(doc.body):
        key = block["key"]
        body, notes = split_notes(block["lines"])
        future = None
        unclear_date = False
        for note in notes:
            if not note.startswith("[시행일"):
                continue
            match = _FUTURE.match(note)
            effective = _day(*match.groups()[:3]) if match else None
            if effective is None or (int(match[4]), int(match[5] or 0)) != key:
                unclear_date = True
            elif effective > checked_on:
                future = effective
        if future:
            reject(key, "시행 예정본")
            continue
        out_of_order = key < previous
        previous = max(previous, key)
        text, unresolved = join_lines(body, spacing)
        flat = _squash(text)
        if law_reason:
            reason = law_reason
        elif _BARE_ARTICLE.match(body[0]):
            reason = "옮겨진 조문"
        elif re.match(r"제\d+조(의\d+)?삭제", flat):
            reason = "삭제된 조문"
        elif unclear_date:
            reason = "조문 시행일 확정 불가"
        elif any(_COURT.search(note) for note in notes):
            reason = "헌법재판소 결정 표기"
        elif out_of_order:
            reason = "조문 순서 이상"
        elif not re.sub(r"^제\d+조(의\d+)?(\(.*?\)|\[.*?\])?", "", flat):
            reason = "본문 없음"
        else:
            reason = None
        if reason:
            reject(key, reason)
            continue
        title = re.match(r"제\d+조(?:의\d+)?[\(\[]((?:[^()\[\]]|\([^()]*\))*)[\)\]]", text)
        rows.append(
            (
                key,
                {
                    "kind": "statute",
                    "name": f"{target.short_name} {article_label(*key)}",
                    "law_name": target.law_name,
                    "short_name": target.short_name,
                    "article": article_label(*key),
                    "title": title[1] if title else "",
                    "text": text,
                    "notes": notes,
                    "pages": block["pages"],
                    "spacing_unresolved": unresolved,
                    "effective_date": doc.effective.isoformat(),
                    "promulgation_no": doc.promulgation_no,
                    "source": SOURCE,
                    "source_url": "https://www.law.go.kr/법령/" + _squash(target.law_name),
                },
            )
        )

    # 같은 번호가 둘 남으면 어느 쪽이 현행인지 알 수 없어 모두 뺀다.
    counts = Counter(key for key, _ in rows)
    for key, count in counts.items():
        if count > 1:
            reject(key, "조문번호 중복")
    passed = [row for key, row in rows if counts[key] == 1]
    return passed, rejected


def law_fixes(rows: Iterable[dict], law_name: str) -> dict[tuple[str, str], bool]:
    return {
        (r["left"], r["right"]): {"yes": True, "no": False}[r["space"]]
        for r in rows
        if r["law_name"] == law_name
    }


# --- 대조 ---


def text_hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def apply_review(rows: list[dict], reviews: list[dict]) -> list[dict]:
    """대조 기록의 PDF·본문 해시가 지금 추출 결과와 같은 조문만 `대조 완료`로 표시한다."""
    recorded = {(r["law_name"], r["article"]): r for r in reviews}
    result = []
    for row in rows:
        review = recorded.get((row["law_name"], row["article"]))
        matches = (
            review is not None
            and review["pdf_sha256"] == row["pdf_sha256"]
            and review["text_sha256"] == text_hash(row["text"])
        )
        result.append(
            {
                **row,
                "status": VERIFIED if matches else UNREVIEWED,
                "checked_on": review["checked_on"] if matches else "",
                "reviewed_by": review["reviewed_by"] if matches else "",
            }
        )
    return result


def load_reviews(path: Path = REVIEW_PATH) -> list[dict]:
    """대조 기록과 띄어쓰기 보정표는 같은 방식의 CSV다."""
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


# --- 실행 ---


def read_pdfs(folder: Path) -> list[tuple[Document, str, list[str]]]:
    """(문서, PDF 해시, 쪽별 글) 목록. 판례처럼 법령 머리말이 없는 PDF는 건너뛴다."""
    logging.getLogger("pypdf").setLevel(logging.ERROR)
    found = []
    for path in sorted(folder.glob("*.pdf")):
        pages = [page.extract_text() or "" for page in PdfReader(path).pages]
        doc = parse_document(pages)
        if doc:
            found.append((doc, hashlib.sha256(path.read_bytes()).hexdigest(), pages))
    return found


def extract(
    documents: list[tuple[Document, str, list[str]]],
    targets: list[Target],
    reviews: list[dict],
    checked_on: date,
    spacing_fixes: list[dict] = (),
) -> tuple[list[dict], list[dict], list[dict], dict]:
    """(검사를 통과한 후보, 색인 대상, 탈락, 보고)"""
    # 폴더에 다른 PDF를 더해도 결과가 바뀌지 않게, 띄어쓰기 근거는 대상 법령에서만 얻는다.
    names = {_squash(target.law_name) for target in targets}
    lines = [
        line
        for doc, _, pages in documents
        if _squash(doc.name) in names
        for page in pages
        for line in page.split("\n")
    ]
    candidates: list[dict] = []
    rejected: list[dict] = []
    failed = []
    for target in targets:
        matches = [d for d in documents if _squash(d[0].name) == _squash(target.law_name)]
        if len(matches) != 1:
            failed.append(
                {"law_name": target.law_name, "reason": f"PDF {len(matches)}개 (1개여야 함)"}
            )
            continue
        doc, pdf_sha256, _ = matches[0]
        spacing = Spacing(lines, law_fixes(spacing_fixes, target.law_name))
        passed, dropped = check_pdf_law(target, doc, spacing, checked_on)
        if not passed:
            failed.append({"law_name": target.law_name, "reason": "통과한 조문 없음"})
        candidates += [
            {**row, "pdf_sha256": pdf_sha256, "text_sha256": text_hash(row["text"])}
            for row in passed
        ]
        rejected += dropped
    candidates = apply_review(candidates, reviews)
    indexed, _ = check_manual(candidates, checked_on)
    laws = {}
    for target in targets:
        name = target.law_name
        laws[name] = {
            "passed_checks": sum(r["law_name"] == name for r in candidates),
            "reviewed": sum(r["law_name"] == name for r in indexed),
            "rejected": dict(Counter(r["reason"] for r in rejected if r["law_name"] == name)),
        }
    report = {
        "checked_on": checked_on.isoformat(),
        "failed_laws": failed,
        "passed_checks": len(candidates),
        "reviewed": len(indexed),
        "unreviewed": len(candidates) - len(indexed),
        "rejected": len(rejected),
        "rejected_by_reason": dict(Counter(r["reason"] for r in rejected)),
        "spacing_unresolved": sum(r["spacing_unresolved"] for r in candidates),
        "laws": laws,
    }
    return candidates, indexed, rejected, report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="법령 PDF 조문 추출·검사")
    parser.add_argument("pdf_dir", type=Path)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)
    if not args.pdf_dir.is_dir():
        print("PDF 폴더가 없습니다", file=sys.stderr)
        return 2
    today = datetime.now(ZoneInfo("Asia/Seoul")).date()
    candidates, indexed, rejected, report = extract(
        read_pdfs(args.pdf_dir),
        load_targets(),
        load_reviews(),
        today,
        load_reviews(SPACING_PATH),
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if report["failed_laws"]:
        print("뽑지 못한 법령이 있어 결과를 저장하지 않았습니다", file=sys.stderr)
        return 1
    args.out.mkdir(parents=True, exist_ok=True)
    outputs = {
        "pdf_candidates.jsonl": candidates,
        "pdf_index.jsonl": indexed,
        "pdf_rejected.jsonl": rejected,
    }
    for name, rows in outputs.items():
        (args.out / name).write_text(
            "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8"
        )
    (args.out / "pdf_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
