"""대조한 법령 자료를 색인 입력 파일로 합친다(SCRUM-233).

실행: `uv run python -m ai_core.contract.law_export <PDF 폴더> <본문 HTML 폴더>`
먼저 `law_collect`를 실행해 7일 안의 `articles.jsonl`이 있어야 한다. 색인할 조문이 API 현행본과
다르면 아무 파일도 만들지 않는다(`law_current.py`).

- `law_articles.jsonl`: SCRUM-234의 적재 형식(조문 하나가 한 줄). `law_scope.csv`의 1·2단계
  조문만 담는다. 하나라도 대조 전이거나 빠지면 아무 파일도 만들지 않는다.
  적재 코드는 정한 7개 항목만 읽고 나머지는 버린다. 그래서 적용 시점을 정한 부칙 원문은
  `text` 뒤에 `[부칙 …]` 표시로 붙인다.
- `law_conditions.jsonl`: 조문별 주의 문구와 부칙 요약. 팀이 쓴 설명이라 법령 본문에 섞지
  않는다. 적재하지 않으며, 법령 확인(`law_review`)은 같은 원본인 `law_cautions.csv`를 직접
  읽어 LLM 에 보내는 조문에만 붙인다.
- `law_extras.jsonl`: 판례 요지와 별표. 조문 번호가 없어 위 적재 형식에 담지 않는다.
  주의 문구(`caution`)와 함께 써야 한다.
- 조례는 대조하지 않아 담지 않는다. 계약서 글은 어디에도 담지 않는다.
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

from ai_core.contract import law_annex, law_case, law_current, law_pdf, law_supplement
from ai_core.contract.law_collect import DEFAULT_OUT, HERE, load_targets

CAUTIONS_PATH = HERE / "law_cautions.csv"
INDEX_TIERS = ("1", "2")
# SCRUM-234 `law_search.LawArticle`의 항목
ARTICLE_FIELDS = (
    "law_name",
    "article_no",
    "title",
    "text",
    "effective_date",
    "source_url",
    "checked_on",
)


class ExportError(Exception):
    """색인 자료를 만들 수 없다."""


def article_no(article: str) -> str:
    """`19조의2` → `19의2`."""
    match = re.fullmatch(r"(\d+)조(?:의(\d+))?", article)
    if not match:
        raise ExportError(f"조문 번호 형식이 아닙니다: {article}")
    return f"{match[1]}의{match[2]}" if match[2] else match[1]


def with_supplements(text: str, links: list[dict]) -> str:
    """같은 부칙 항목이 두 번 연결돼도 원문은 한 번만 붙인다."""
    blocks = dict.fromkeys(f"[부칙 {link['supplement']}]\n{link['text']}" for link in links)
    return "\n\n".join([text, *blocks])


def cautions_for(cautions: list[dict], law_name: str, article: str) -> list[str]:
    return [
        row["caution"]
        for row in cautions
        if row["law_name"] == law_name and row["article"] in ("*", article)
    ]


def build_articles(
    scope: dict[str, set[str]], rows: list[dict], links: list[dict], cautions: list[dict]
) -> tuple[list[dict], list[dict]]:
    """(적재 형식의 조문, 조문별 조건)"""
    by_key = {(r["law_name"], r["article"]): r for r in rows}
    wanted = [(law, article) for law, articles in scope.items() for article in articles]
    missing = [
        f"{law} {article}"
        for law, article in wanted
        if by_key.get((law, article), {}).get("status") != "대조 완료"
    ]
    if missing:
        raise ExportError(f"대조하지 않았거나 없는 조문 {len(missing)}개: {sorted(missing)[:10]}")
    for entry in [*links, *cautions]:
        article = entry["article"]
        if article != "*" and (entry["law_name"], article) not in by_key:
            raise ExportError(f"없는 조문을 가리킵니다: {entry['law_name']} {article}")
    articles, conditions = [], []
    order = sorted(wanted, key=lambda k: (k[0], [int(n) for n in re.findall(r"\d+", k[1])]))
    for law, article in order:
        row = by_key[law, article]
        linked = [x for x in links if (x["law_name"], x["article"]) == (law, article)]
        number = article_no(article)
        articles.append(
            {
                "law_name": law,
                "article_no": number,
                "title": row["title"],
                "text": with_supplements(row["text"], linked),
                "effective_date": row["effective_date"],
                "source_url": row["source_url"],
                "checked_on": row["checked_on"],
            }
        )
        notes = cautions_for(cautions, law, article)
        if notes or linked:
            conditions.append(
                {
                    "law_name": law,
                    "article_no": number,
                    "cautions": notes,
                    "supplements": [
                        {"supplement": x["supplement"], "summary": x["summary"]} for x in linked
                    ],
                }
            )
    return articles, conditions


def build_extras(cases: list[dict], annexes: list[dict], expected: tuple[int, int]) -> list[dict]:
    if (len(cases), len(annexes)) != expected:
        raise ExportError(
            f"대조 완료한 판례·별표 수가 기록과 다릅니다: {len(cases)}·{len(annexes)}"
        )
    keys = (
        "kind",
        "name",
        "text",
        "caution",
        "articles",
        "effective_date",
        "source",
        "source_url",
        "checked_on",
        "reviewed_by",
    )
    extras = [{key: row[key] for key in keys} for row in [*cases, *annexes]]
    for extra, row in zip(extras, [*cases, *annexes], strict=True):
        if row["kind"] == "annex":
            extra["scope"], extra["law_name"] = row["scope"], row["law_name"]
    return extras


def _supplement_rows(html_dir: Path) -> list[dict]:
    rows: list[dict] = []
    for law_name, articles in law_supplement.scoped_articles().items():
        name = re.compile(re.escape(re.sub(r"\s+", "", law_name)) + r"_\d+_\d{8}\.html")
        files = [p for p in html_dir.glob("*.html") if name.fullmatch(p.name)]
        if len(files) != 1:
            raise ExportError(f"{law_name}: 본문 HTML {len(files)}개 (1개여야 함)")
        rows += law_supplement.candidates(files[0].read_text(encoding="utf-8"), law_name, articles)
    return rows


def export(
    pdf_dir: Path, html_dir: Path, checked_on: date, api_path: Path
) -> dict[str, list[dict]]:
    candidates, _, _, report = law_pdf.extract(
        law_pdf.read_pdfs(pdf_dir),
        load_targets(),
        law_pdf.load_reviews(),
        checked_on,
        law_pdf.load_reviews(law_pdf.SPACING_PATH),
    )
    if report["failed_laws"]:
        raise ExportError(f"뽑지 못한 법령: {report['failed_laws']}")
    try:
        links = law_supplement.linked_clauses(
            law_supplement.load_links(), _supplement_rows(html_dir)
        )
    except ValueError as exc:
        raise ExportError(str(exc)) from None
    with CAUTIONS_PATH.open(encoding="utf-8") as f:
        cautions = list(csv.DictReader(f))
    scope = law_supplement.scoped_articles(INDEX_TIERS)
    wanted = [(law, article) for law, articles in scope.items() for article in articles]
    try:
        rows = law_current.current_rows(
            wanted,
            candidates,
            law_current.load_api(api_path),
            law_current.load_overrides(),
            checked_on,
        )
    except law_current.CurrencyError as exc:
        raise ExportError(str(exc)) from None
    articles, conditions = build_articles(scope, rows, links, cautions)
    extras = build_extras(
        law_case.build(pdf_dir, checked_on)[1],
        law_annex.build(pdf_dir, checked_on)[1],
        (len(law_case.load_cases()), len(law_annex.load_annexes())),
    )
    return {"law_articles": articles, "law_conditions": conditions, "law_extras": extras}


def write(outputs: dict[str, list[dict]], out: Path, checked_on: date) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    manifest = {"created_on": checked_on.isoformat(), "files": {}}
    for name, rows in outputs.items():
        body = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
        (out / f"{name}.jsonl").write_text(body, encoding="utf-8")
        manifest["files"][f"{name}.jsonl"] = {
            "rows": len(rows),
            "sha256": hashlib.sha256(body.encode()).hexdigest(),
        }
    (out / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="대조한 법령 자료를 색인 입력으로 합친다")
    parser.add_argument("pdf_dir", type=Path)
    parser.add_argument("html_dir", type=Path)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT / "index")
    parser.add_argument("--api", type=Path, default=DEFAULT_OUT / "articles.jsonl")
    args = parser.parse_args(argv)
    today = datetime.now(ZoneInfo("Asia/Seoul")).date()
    try:
        outputs = export(args.pdf_dir, args.html_dir, today, args.api)
    except (ExportError, OSError) as exc:
        print(f"색인 파일을 만들지 않았습니다: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(write(outputs, args.out, today), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
