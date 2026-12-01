"""국가법령정보 Open API(법제처)에서 관계 법령의 현행 조문을 받아 검사한다(SCRUM-233, M5 R14).

실행: `uv run python -m ai_core.contract.law_collect` (환경 변수 `LAW_OPEN_API_OC` 필요)

- 받을 법령과 조문은 `law_targets.csv`에 있는 것뿐이다. 조문 칸이 비면 전체다.
  `10`은 10조만, `10의2`는 10조의2만, `618-654`는 가지번호를 포함한 구간이다.
- 색인 대상(`articles.jsonl`)에는 법령명·조문번호·시행일 검사를 통과한 조문만 들어간다.
- API로 받지 않은 자료(PDF·판례)는 `manual.jsonl`에서 `대조 완료`인 것만 들어간다.
- 인증값 OC는 요청 주소에만 쓴다. 예외·로그·결과 파일에 주소를 남기지 않는다.
- `LAW_OPEN_API_REFERER`를 지정하면 Referer 헤더로 보낸다. 값은 활용신청에 등록한 도메인만 쓴다.
- 목록은 `target=eflaw`의 현행(`nw=3`)으로 찾고 본문은 `target=law`로 받는다. 2026-12-01 실제
  호출에서 `target=eflaw`의 JSON 본문은 미신청 접근 안내가 왔고 `target=law`는 JSON이 왔다.
- 두 조회의 기준이 다를 수 있어, 본문의 공포번호·시행일이 목록의 현행본과 다르면
  `target=eflaw`의 XML로 다시 받는다. 그 본문도 다르면 그 법령을 실패로 처리한다.
  (2026-12-01 실제 호출에서 28개 중 3개의 `target=law` 본문이 목록과 시행일이 달랐다.)
- 응답의 JSON 구조는 안내 페이지에 없다. 2026-12-01 전체 수집(법령 28개, 조문 156개)의 본문을
  PDF에서 뽑은 조문과 비교했다. 공백·줄바꿈, 큰따옴표 모양, 가운뎃점, 날짜 뒤 마침표를 맞추면
  156개가 모두 같았다. 띄어쓰기는 비교하지 않았다. 대상을 177개로 늘린 수집에서는 건축법
  79조·80조의 PDF에 시행 전 개정이 섞인 것이 드러났다(`law_current.py`).
"""

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime
from http.client import HTTPException
from pathlib import Path
from zoneinfo import ZoneInfo

# 안내 페이지의 주소는 http지만 OC가 평문으로 나가지 않게 https만 쓴다.
BASE_URL = "https://www.law.go.kr/DRF/"
OC_ENV = "LAW_OPEN_API_OC"
REFERER_ENV = "LAW_OPEN_API_REFERER"
SOURCE = "법제처 국가법령정보센터"
INTERVAL_SECONDS = 1.0
VERIFIED = "대조 완료"

HERE = Path(__file__).parent
DEFAULT_OUT = HERE.parents[2] / "data" / "laws"  # gitignore


class LawApiError(RuntimeError):
    """API 호출 실패. 메시지에 요청 주소와 OC를 넣지 않는다."""


@dataclass(frozen=True)
class Target:
    short_name: str  # legal_articles.csv 의 약칭
    law_name: str
    articles: str  # 빈 값이면 전체

    def wants(self, number: int, branch: int) -> bool:
        if not self.articles:
            return True
        for token in self.articles.split(";"):
            if "-" in token:
                first, last = (int(v) for v in token.split("-"))
                if first <= number <= last:
                    return True
            elif _parse_token(token) == (number, branch):
                return True
        return False

    def named_articles(self) -> list[tuple[int, int]]:
        """목록에 적은 조문. 구간은 양 끝만 확인한다(사이에는 없는 번호가 있을 수 있다)."""
        tokens = self.articles.split(";") if self.articles else []
        return [_parse_token(part) for token in tokens for part in token.split("-")]


def _parse_token(token: str) -> tuple[int, int]:
    number, _, branch = token.partition("의")
    return int(number), int(branch or 0)


def article_label(number: int, branch: int) -> str:
    return f"{number}조의{branch}" if branch else f"{number}조"


def load_targets(path: Path = HERE / "law_targets.csv") -> list[Target]:
    with path.open(encoding="utf-8") as f:
        return [Target(**row) for row in csv.DictReader(f)]


# --- 호출 ---


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """다른 주소(특히 http)로 넘어가며 OC가 새지 않게 리다이렉트를 따르지 않는다."""

    def redirect_request(self, *args, **kwargs):
        return None


def _open(request: urllib.request.Request, timeout: float) -> bytes:
    with urllib.request.build_opener(_NoRedirect).open(request, timeout=timeout) as resp:
        return resp.read()


class LawClient:
    def __init__(
        self,
        oc: str,
        *,
        referer: str = "",
        opener: Callable[[urllib.request.Request, float], bytes] = _open,
        sleep: Callable[[float], None] = time.sleep,
        timeout: float = 30.0,
    ):
        self._oc = oc
        self._headers = {"Referer": referer} if referer else {}
        self._opener = opener
        self._sleep = sleep
        self._timeout = timeout
        self._called = False

    def _fetch(self, endpoint: str, output: str, params: dict[str, str]) -> bytes:
        if self._called:
            self._sleep(INTERVAL_SECONDS)
        self._called = True
        query = urllib.parse.urlencode({"OC": self._oc, "type": output, **params})
        try:
            request = urllib.request.Request(f"{BASE_URL}{endpoint}?{query}", headers=self._headers)
            raw = self._opener(request, self._timeout)
        except (OSError, HTTPException, ValueError) as exc:
            status = getattr(exc, "code", None)
            detail = f"HTTP {status}" if status else type(exc).__name__
            # 원래 예외에는 요청 주소가 남을 수 있어 연결하지 않는다.
            raise LawApiError(f"{endpoint} 호출 실패: {detail}") from None
        return raw

    def _unreadable(self, endpoint: str, raw: bytes, output: str) -> LawApiError:
        """HTTP 200으로 오류 안내 HTML이 온다. 본문은 메시지에 넣지 않는다."""
        if "미신청된" in raw.decode("utf-8", "replace"):
            return LawApiError(
                f"{endpoint} 거절: 신청하지 않은 목록/본문입니다. "
                "OPEN API 신청에서 법령종류와 출력 형태를 확인하세요"
            )
        return LawApiError(f"{endpoint} 응답이 {output}이 아닙니다")

    def _check_refusal(self, endpoint: str, body: dict) -> None:
        if "result" in body and "msg" in body:  # 인증 실패 등
            message = f"{body['result']} {body['msg']}".replace(self._oc, "***")
            raise LawApiError(f"{endpoint} 거절: {message}")

    def get(self, endpoint: str, **params: str) -> dict:
        raw = self._fetch(endpoint, "JSON", params)
        try:
            body = json.loads(raw)
        except ValueError:
            raise self._unreadable(endpoint, raw, "JSON") from None
        if not isinstance(body, dict):
            raise LawApiError(f"{endpoint} 응답 형식이 다릅니다")
        self._check_refusal(endpoint, body)
        return body

    def get_xml(self, endpoint: str, **params: str) -> dict:
        """XML 응답을 JSON 응답과 같은 모양의 dict로 돌려준다. `{최상위 이름: 내용}`."""
        raw = self._fetch(endpoint, "XML", params)
        # 법령 응답에는 DTD가 없다. 엔티티 정의가 있는 문서는 해석하지 않는다.
        if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
            raise self._unreadable(endpoint, raw, "XML")
        try:
            root = ET.fromstring(raw)
        except ET.ParseError:
            raise self._unreadable(endpoint, raw, "XML") from None
        value = _element_value(root)
        if isinstance(value, dict):
            self._check_refusal(endpoint, value)
        return {root.tag: value}


def _element_value(element: ET.Element):
    """자식이 없으면 글, 있으면 dict. 같은 이름이 여러 번 나오면 목록으로 모은다."""
    if not len(element):
        lines = (element.text or "").split("\n")
        return "\n".join(line.strip() for line in lines if line.strip())
    grouped: dict[str, list] = {}
    for child in element:
        grouped.setdefault(child.tag, []).append(_element_value(child))
    return {tag: values[0] if len(values) == 1 else values for tag, values in grouped.items()}


def _as_list(value) -> list:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def _squash(text: str) -> str:
    return re.sub(r"\s+", "", text)


def find_current(client: LawClient, law_name: str) -> dict | None:
    """현행 목록에서 법령명이 똑같은 법령의 판이 하나일 때만 그 목록 항목을 돌려준다."""
    body = client.get("lawSearch.do", target="eflaw", query=law_name, nw="3", display="100")
    search = body.get("LawSearch")
    if not isinstance(search, dict):
        raise LawApiError("lawSearch.do 응답 형식이 다릅니다")
    matches = {
        (str(item["법령ID"]), *_version(item)): item
        for item in _as_list(search.get("law"))
        if _squash(str(item.get("법령명한글", ""))) == _squash(law_name)
    }
    return matches.popitem()[1] if len(matches) == 1 else None


def _version(info: dict) -> tuple[str, str]:
    """(공포번호, 시행일자). 목록과 본문의 앞자리 0 차이는 무시한다."""
    return (
        str(info.get("공포번호") or "").strip().lstrip("0"),
        str(info.get("시행일자") or "").strip(),
    )


def same_version(item: dict, law: dict) -> bool:
    """본문이 목록의 현행본과 같은 판인지 본다. 값이 없으면 같다고 보지 않는다."""
    listed = _version(item)
    return all(listed) and listed == _version(law.get("기본정보") or {})


def fetch_law(client: LawClient, law_id: str) -> dict:
    return _law_body(client.get("lawService.do", target="law", ID=law_id))


def fetch_law_in_force(client: LawClient, law_id: str) -> dict:
    """시행일 기준 현행 본문. JSON은 미신청이라 XML로 받는다."""
    return _law_body(client.get_xml("lawService.do", target="eflaw", ID=law_id))


def _law_body(body: dict) -> dict:
    law = body.get("법령")
    if not isinstance(law, dict):
        raise LawApiError("lawService.do 응답 형식이 다릅니다")
    return law


# --- 검사 ---


def parse_date(value) -> date | None:
    text = str(value or "")
    if not re.fullmatch(r"\d{8}", text):
        return None
    try:
        return datetime.strptime(text, "%Y%m%d").date()
    except ValueError:
        return None


def _lines(value) -> list[str]:
    """내용 칸은 문자열이거나 겹친 목록일 수 있다."""
    if isinstance(value, list):
        return [line for item in value for line in _lines(item)]
    text = str(value or "").strip()
    return [text] if text else []


def article_text(unit: dict) -> str:
    lines = _lines(unit.get("조문내용"))
    # 항 번호 없이 호만 있는 조문은 `항` 안에 `호`만 온다.
    for paragraph in _as_list(unit.get("항")):
        lines += _lines(paragraph.get("항내용"))
        for item in _as_list(paragraph.get("호")):
            lines += _lines(item.get("호내용"))
            for sub in _as_list(item.get("목")):
                lines += _lines(sub.get("목내용"))
    return "\n".join(lines)


def check_law(target: Target, law: dict, checked_on: date) -> tuple[list[dict], list[dict]]:
    """(색인 대상, 탈락) 조문. 대상 목록에 없는 조문과 장·절 제목은 어느 쪽에도 넣지 않는다."""
    info = law.get("기본정보") or {}
    name = str(info.get("법령명_한글", "")).strip()
    law_date = parse_date(info.get("시행일자"))
    law_reason = None
    if _squash(name) != _squash(target.law_name):
        law_reason = "법령명 불일치"
    elif law_date is None:
        law_reason = "법령 시행일 없음·형식 오류"
    elif law_date > checked_on:
        law_reason = "법령 시행일이 확인일 이후"

    passed: list[dict] = []
    rejected: list[dict] = []
    found: set[tuple[int, int]] = set()

    def reject(article: str, reason: str) -> None:
        rejected.append({"law_name": target.law_name, "article": article, "reason": reason})

    for unit in _as_list((law.get("조문") or {}).get("조문단위")):
        if unit.get("조문여부") != "조문":
            continue
        try:
            number = int(unit.get("조문번호"))
            branch = int(unit.get("조문가지번호") or 0)
        except (TypeError, ValueError):
            reject("?", "조문번호 없음·형식 오류")
            continue
        if not target.wants(number, branch):
            continue
        label = article_label(number, branch)
        text = article_text(unit)
        heading = re.match(r"제(\d+)조(?:의(\d+))?", _squash(text))
        article_date = parse_date(unit.get("조문시행일자"))
        title = str(unit.get("조문제목") or "").strip()
        if (number, branch) in found:
            reason = "조문번호 중복"
            # 어느 쪽이 맞는지 알 수 없으므로 먼저 통과한 것도 뺀다.
            passed[:] = [row for row in passed if row["article"] != label]
        elif law_reason:
            reason = law_reason
        elif heading is None or (int(heading[1]), int(heading[2] or 0)) != (number, branch):
            reason = "조문번호가 본문과 다름"
        elif re.match(r"제\d+조(의\d+)?삭제", _squash(text)):
            reason = "삭제된 조문"
        elif article_date is None:
            reason = "조문 시행일 없음·형식 오류"
        elif article_date > checked_on:
            reason = "조문 시행일이 확인일 이후"
        elif not re.sub(r"^제\d+조(의\d+)?(\([^)]*\))?", "", _squash(text)):
            reason = "본문 없음"
        else:
            reason = None
        found.add((number, branch))
        if reason:
            reject(label, reason)
            continue
        passed.append(
            {
                "kind": "statute",
                "law_name": target.law_name,
                "short_name": target.short_name,
                "article": label,
                "title": title,
                "text": text,
                "law_effective_date": law_date.isoformat(),
                "article_effective_date": article_date.isoformat(),
                "source": SOURCE,
                "source_url": "https://www.law.go.kr/법령/" + _squash(target.law_name),
                "checked_on": checked_on.isoformat(),
            }
        )

    for number, branch in dict.fromkeys(target.named_articles()):
        if (number, branch) not in found:
            reject(article_label(number, branch), law_reason or "응답에 없음")
    if law_reason and not rejected:
        reject("전체", law_reason)
    return passed, rejected


def check_manual(rows: list[dict], checked_on: date) -> tuple[list[dict], list[dict]]:
    """PDF·판례처럼 API로 받지 않은 자료는 원문과 대조한 것만 통과시킨다."""
    passed, rejected = [], []
    required = ("kind", "name", "text", "source", "source_url")
    for row in rows:
        reason = None
        if row.get("status") != VERIFIED:
            reason = "원문 대조 전"
        elif any(not str(row.get(key) or "").strip() for key in required):
            reason = "필수 항목 없음"
        else:
            try:
                effective = date.fromisoformat(row.get("effective_date") or "")
                compared = date.fromisoformat(row.get("checked_on") or "")
            except (TypeError, ValueError):
                reason = "시행일·대조일 없음·형식 오류"
            else:
                if effective > checked_on or compared > checked_on:
                    reason = "시행일·대조일이 확인일 이후"
        if reason:
            rejected.append({"name": row.get("name"), "reason": reason})
        else:
            passed.append(row)
    return passed, rejected


def compare_with_table(articles: list[dict], table: list[dict]) -> list[dict]:
    """SCRUM-140 대조표의 법령 조문과 비교한다. 다른 점을 보고만 하고 빼지는 않는다."""
    collected = {f"{a['short_name']} {a['article']}": a for a in articles}
    differences = []
    for row in table:
        if row["kind"] != "statute" or row["status"] != VERIFIED:
            continue
        article = collected.get(row["name"])
        if article is None:
            differences.append({"name": row["name"], "difference": "색인 대상에 없음"})
            continue
        if _comparable(article["title"]) != _comparable(row["title"]):
            differences.append({"name": row["name"], "difference": "조문 제목 다름"})
        if article["law_effective_date"] != row["effective_date"]:
            differences.append({"name": row["name"], "difference": "법령 시행일 다름"})
    return differences


def _comparable(title: str) -> str:
    return re.sub(r"[\s·ㆍ・]", "", title)


# --- 실행 ---


def collect(
    client: LawClient,
    targets: list[Target],
    checked_on: date,
    *,
    manual: list[dict],
    table: list[dict],
    progress: Callable[[str], None] = lambda message: None,
) -> tuple[list[dict], list[dict], dict]:
    articles: list[dict] = []
    rejected: list[dict] = []
    failed_laws = []
    version_mismatches = []
    xml_laws = []
    for index, target in enumerate(targets, 1):
        progress(f"[{index}/{len(targets)}] {target.law_name}")
        item = find_current(client, target.law_name)
        if item is None:
            failed_laws.append(target.law_name)
            continue
        law = fetch_law(client, str(item["법령ID"]))
        if not same_version(item, law):
            first = _version(law.get("기본정보") or {})
            progress("  현행본과 달라 eflaw XML로 다시 받습니다")
            law = fetch_law_in_force(client, str(item["법령ID"]))
            if not same_version(item, law):
                failed_laws.append(target.law_name)
                version_mismatches.append(
                    {
                        "law_name": target.law_name,
                        "listed": _version(item),
                        "received": first,
                        "received_xml": _version(law.get("기본정보") or {}),
                    }
                )
                continue
            xml_laws.append(target.law_name)
        passed, dropped = check_law(target, law, checked_on)
        if not passed:
            failed_laws.append(target.law_name)
        articles += passed
        rejected += dropped
    manual_passed, manual_rejected = check_manual(manual, checked_on)
    report = {
        "checked_on": checked_on.isoformat(),
        "source": SOURCE,
        "target_laws": len(targets),
        "collected_laws": len({a["law_name"] for a in articles}),
        "failed_laws": failed_laws,
        "version_mismatches": version_mismatches,
        "xml_laws": xml_laws,
        "articles": len(articles),
        "articles_by_law": dict(Counter(a["law_name"] for a in articles)),
        "rejected_articles": len(rejected),
        "rejected_by_reason": dict(Counter(r["reason"] for r in rejected)),
        "manual_passed": len(manual_passed),
        "manual_rejected": len(manual_rejected),
        "table_differences": compare_with_table(articles, table),
    }
    return articles + manual_passed, rejected + manual_rejected, report


def _write_jsonl(path: Path, rows: list[dict]) -> None:
    path.write_text(
        "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="관계 법령 수집·검사")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)

    oc = os.environ.get(OC_ENV, "").strip()
    if not oc:
        print(f"환경 변수 {OC_ENV} 가 없습니다", file=sys.stderr)
        return 2
    manual_path = args.out / "manual.jsonl"
    manual = []
    if manual_path.exists():
        manual = [json.loads(line) for line in manual_path.read_text("utf-8").splitlines() if line]
    with (HERE / "legal_articles.csv").open(encoding="utf-8") as f:
        table = list(csv.DictReader(f))
    referer = os.environ.get(REFERER_ENV, "").strip()
    today = datetime.now(ZoneInfo("Asia/Seoul")).date()
    try:
        articles, rejected, report = collect(
            LawClient(oc, referer=referer),
            load_targets(),
            today,
            manual=manual,
            table=table,
            progress=lambda message: print(message, file=sys.stderr, flush=True),
        )
    except LawApiError as exc:
        # 일부만 받은 결과로 이전 파일을 덮지 않는다.
        print(exc, file=sys.stderr)
        return 1

    print(json.dumps(report, ensure_ascii=False, indent=2))
    if report["failed_laws"]:
        print("받지 못한 법령이 있어 결과를 저장하지 않았습니다", file=sys.stderr)
        return 1
    args.out.mkdir(parents=True, exist_ok=True)
    _write_jsonl(args.out / "articles.jsonl", articles)
    _write_jsonl(args.out / "rejected.jsonl", rejected)
    (args.out / "report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
