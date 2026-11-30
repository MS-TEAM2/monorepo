"""부칙에서 조문의 적용 시점을 정한 항목(적용례·경과조치·특례)을 뽑는다(SCRUM-233).

실행: `uv run python -m ai_core.contract.law_supplement <본문 HTML 폴더>`

- 대상은 `law_scope.csv`의 1·2단계 법령이다. HTML은 국가법령정보센터의 본문(과거 부칙 포함)이다.
- 그 법을 고친 부칙만 본다. 다른 법을 고치며 함께 실린 타법개정 부칙은 그 법의 이야기라 뺀다.
- 결과는 후보다. 조문 번호는 부칙이 만들어질 때의 번호라, 지금 조문과 같은 내용인지는
  사람이나 AI가 읽고 `law_supplement_links.csv`에 정해야 한다.
"""

import argparse
import csv
import hashlib
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

from ai_core.contract.law_collect import DEFAULT_OUT, HERE

_VOID = {"br", "img", "input", "meta", "link", "hr"}
_HEADER = re.compile(r"<\s*([^<>]*?제\s*\d+호[^<>]*)>\s*(.*)$")
_CLAUSE_START = re.compile(r"^(?:제\d+조(?:의\d+)?\s*\(|[①-⑳]\s*\()")
_TITLE = re.compile(r"^(?:제\d+조(?:의\d+)?|[①-⑳])?\s*\(((?:[^()]|\([^()]*\))*)\)")
_ARTICLE = r"제\d+조(?:의\d+)?"
# `「민법」 제1조 및 제2조`처럼 다른 법의 조문을 가리키는 부분
_OTHER_LAW = re.compile(
    rf"「[^」]*」(?:\s*(?:부터|까지)?[ㆍ,]?\s*(?:및|또는)?\s*(?:같은 법\s*)?"
    rf"{_ARTICLE}(?:제\d+항)?(?:제\d+호)?)*"
)


class _Supplements(HTMLParser):
    """`div#arDivArea` 안의 `div.pgroup`마다 (제목 글, 본문 문단들)을 모은다.

    속성값에 `<법률 제…호>`가 들어 있어 정규식으로 태그를 지우면 안 된다.
    """

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.groups: list[tuple[str, list[str]]] = []
        self.depth = 0
        self.area: int | None = None
        self.paragraph: str | None = None
        self.parts: list[str] = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "div":
            self.depth += 1
            if attrs.get("id") == "arDivArea":
                self.area = self.depth
            elif self.area is not None and attrs.get("class") == "pgroup":
                self.groups.append(("", []))
        elif tag == "p" and self.area is not None and self.groups:
            self.paragraph = attrs.get("class") or ""
            self.parts = []

    def handle_endtag(self, tag):
        if tag == "div":
            if self.area == self.depth:
                self.area = None
            self.depth -= 1
        elif tag == "p" and self.paragraph is not None:
            text = " ".join("".join(self.parts).split())
            head, body = self.groups[-1]
            if self.paragraph == "pty3" and not head:
                self.groups[-1] = (text, body)
            elif self.paragraph.startswith("pty3_dep") and text:
                body.append(text)
            self.paragraph = None

    def handle_data(self, data):
        if self.paragraph is not None:
            self.parts.append(data)


def parse_supplements(page: str) -> list[dict]:
    parser = _Supplements()
    parser.feed(page)
    result = []
    for head, body in parser.groups:
        match = _HEADER.search(head)
        if not match:
            raise ValueError(f"부칙 제목을 읽지 못했습니다: {head[:60]}")
        result.append(
            {"label": " ".join(match[1].split()), "other_law": match[2].strip(), "paragraphs": body}
        )
    return result


def split_clauses(paragraphs: list[str]) -> list[str]:
    clauses: list[list[str]] = []
    for line in paragraphs:
        if _CLAUSE_START.match(line) or not clauses:
            clauses.append([line])
        else:
            clauses[-1].append(line)
    return ["\n".join(lines) for lines in clauses]


def clause_title(clause: str) -> str:
    match = _TITLE.match(clause)
    return match[1] if match else ""


def is_applicability(clause: str) -> bool:
    """적용 시점을 정할 수 있는 항목. 놓치지 않게 넓게 잡고 읽어서 거른다."""
    title = clause_title(clause)
    if re.search(r"다른\s*(법률|법령)", title):
        return False
    if re.search(r"적용|경과|특례|유효기간", title):
        return True
    if title.startswith("시행일") and "다만" in clause:
        return True
    return not title and bool(re.search(r"적용한다|적용하지|적용하되|종전", clause))


def _key(article: str) -> tuple[int, int]:
    match = re.match(r"(\d+)조(?:의(\d+))?", article)
    return int(match[1]), int(match[2] or 0)


def referenced(clause: str, articles: set[str], is_decree: bool) -> tuple[list[str], int]:
    """(대상 조문 가운데 이 항목이 가리키는 것, 자기 법의 조문을 가리킨 횟수)"""
    title = _TITLE.match(clause)
    own = _OTHER_LAW.sub(" ", clause[title.end() :] if title else clause)
    if is_decree:  # 시행령의 `법 제N조`는 상위 법률의 조문이다.
        own = re.sub(rf"(?<![가-힣])법\s*{_ARTICLE}", " ", own)
    found: set[str] = set()
    span = r"제(\d+조(?:의\d+)?)(?:제\d+항)?부터\s*제(\d+조(?:의\d+)?)"
    for first, last in re.findall(span, own):
        found |= {a for a in articles if _key(first) <= _key(a) <= _key(last)}
    mentioned = re.findall(r"제(\d+조(?:의\d+)?)", own)
    found |= set(mentioned) & articles
    return sorted(found, key=_key), len(mentioned)


def candidates(page: str, law_name: str, articles: set[str]) -> list[dict]:
    rows = []
    for supplement in parse_supplements(page):
        if supplement["other_law"]:
            continue
        for clause in split_clauses(supplement["paragraphs"]):
            if not is_applicability(clause):
                continue
            refs, mentions = referenced(clause, articles, law_name.endswith("시행령"))
            if refs:
                bucket = "대상 조문 지목"
            elif not mentions:
                bucket = "조문 지목 없음"
            else:
                bucket = "다른 조문만 지목"
            rows.append(
                {
                    "law_name": law_name,
                    "supplement": supplement["label"],
                    "title": clause_title(clause),
                    "refs": refs,
                    "bucket": bucket,
                    "text": clause,
                    "text_sha256": hashlib.sha256(clause.encode()).hexdigest(),
                }
            )
    return rows


def linked_clauses(links: list[dict], rows: list[dict]) -> list[dict]:
    """연결표의 조문에 부칙 원문을 붙인다. 원문이 바뀌었거나 없으면 멈춘다."""
    by_key = {(r["law_name"], r["supplement"], r["text_sha256"]): r for r in rows}
    result = []
    for link in links:
        row = by_key.get((link["law_name"], link["supplement"], link["text_sha256"]))
        if row is None:
            raise ValueError(
                f"연결한 부칙을 찾지 못했습니다(원문 변경 확인): "
                f"{link['law_name']} {link['article']} {link['supplement']}"
            )
        result.append({**link, "title": row["title"], "text": row["text"]})
    return result


def load_links(path: Path = HERE / "law_supplement_links.csv") -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def scoped_articles(
    tiers: tuple[str, ...] = ("1", "2"), path: Path = HERE / "law_scope.csv"
) -> dict[str, set[str]]:
    laws: dict[str, set[str]] = {}
    with path.open(encoding="utf-8") as f:
        for row in csv.DictReader(f):
            if row["tier"] in tiers:
                laws.setdefault(row["law_name"], set()).add(row["article"])
    return laws


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="부칙의 적용례·경과조치 후보 추출")
    parser.add_argument("html_dir", type=Path)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)
    rows: list[dict] = []
    for law_name, articles in scoped_articles().items():
        name = re.compile(re.escape(re.sub(r"\s+", "", law_name)) + r"_\d+_\d{8}\.html")
        files = [p for p in args.html_dir.glob("*.html") if name.fullmatch(p.name)]
        if len(files) != 1:
            print(f"{law_name}: HTML {len(files)}개 (1개여야 함)", file=sys.stderr)
            return 1
        page = files[0].read_text(encoding="utf-8")
        found = candidates(page, law_name, articles)
        supplements = parse_supplements(page)
        own = sum(not s["other_law"] for s in supplements)
        print(f"{law_name}: 부칙 {len(supplements)} / 자기 개정 {own} / 후보 {len(found)}")
        rows += found
    try:
        linked = linked_clauses(load_links(), rows)
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 1
    args.out.mkdir(parents=True, exist_ok=True)
    for name, records in (("supplement_candidates", rows), ("supplement_links", linked)):
        (args.out / f"{name}.jsonl").write_text(
            "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in records), encoding="utf-8"
        )
    print("조문에 연결한 부칙", len(linked))
    for bucket in ("대상 조문 지목", "조문 지목 없음", "다른 조문만 지목"):
        print(bucket, sum(r["bucket"] == bucket for r in rows))
    return 0


if __name__ == "__main__":
    sys.exit(main())
