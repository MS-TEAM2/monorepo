"""월세·관리비의 부가세 포함 여부를 알 수 없는 금액 줄 찾기 (스펙 R5 / SCRUM-229).

판정 기준 R04 의 부가세 항목이다. LLM 이 계약서 전체의 부가세 표기를 안정적으로 판단하지 못해
코드로 판단한다 (SCRUM-227). LLM 을 부르지 않으므로 같은 글에는 같은 결과가 나온다.
**애매하면 찾지 않는다.** 마스킹한 글만 보며 글은 로그에 남기지 않는다 (R10).

- 월세와 관리비를 따로 본다. 항목 이름 바로 뒤에 숫자와 "원"이 있는 것만 금액으로 본다.
  같은 항목에 서로 다른 금액이 있으면 어느 것인지 몰라 뺀다.
- 부가세 말이 있는 문장이 그 항목 이름을 함께 적었거나 "모든 금액"처럼 전체에 적용하면 아는 것으로
  본다. 한 항목의 표기는 다른 항목에 적용하지 않는다.
- 부가세 말이 있는데 어느 항목도 적지 않은 문장이 하나라도 있으면 적용 범위를 몰라 아무것도 찾지
  않는다.
- 문장은 "다."로 끝나거나 다음 줄이 번호·항목 이름으로 시작하면 끝난 것으로 본다. 줄과 쪽이 나뉘어도
  이어 읽는다.

한계: 한글 숫자 금액("이백만 원"), 이름 없이 적은 금액, 낯선 표현은 찾지 못한다.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass

Position = tuple[int, int]  # (쪽, 줄)

# "월세"는 붙여 쓴 것만 본다. "매월 세금", "3개월 세금"의 글자를 월세로 읽지 않는다
_RENT_NAME = r"(?:차임|임대료|(?<![매개\d])월세(?!금))"
_MGMT_NAME = r"관리비"
_RENT_WORD = re.compile(_RENT_NAME)
_MGMT_WORD = re.compile(_MGMT_NAME)
# 항목 이름 바로 뒤의 금액. 사이에는 조사 은·는, 쌍점, 닫는 괄호, "월·매월·매달·금" 만 허용한다
_AFTER_NAME = (
    r"\s*\)?\s*(?:은|는)?\s*[:：]?\s*(?:(?:매월|매달|월)\s*)?(?:금\s*)?"
    r"(?P<amount>\d[\d,]*)\s*(?P<unit>만\s*)?원"
)
_AMOUNTS = {
    "rent": re.compile(_RENT_NAME + _AFTER_NAME),
    "management_fee": re.compile(_MGMT_NAME + _AFTER_NAME),
}
_NAMES = {"rent": _RENT_WORD, "management_fee": _MGMT_WORD}
# 금액 앞에 있으면 월세·관리비 약정이 아니라 다른 돈 이야기다
_OTHER_MONEY_BEFORE = re.compile(r"위약금|연체|손해배상|지연")
# 금액 바로 뒤에 있으면 약정 금액이 아니라 변동 폭이나 기준값이다
_NOT_THE_PRICE_AFTER = re.compile(r"^.{0,8}?(?:인상|증액|감액|인하|올리|올린|내리|이상|이하|초과)")

_VAT = re.compile(r"부가\s*(?:가치)?\s*세|VAT|V\.A\.T", re.IGNORECASE)
_ALL_AMOUNTS = re.compile(r"(?:모든|위의?|상기|각|전체|일체의?)\s*(?:의\s*)?(?:금액|대금|비용|돈)")

_PAGE_FOOTER = re.compile(r"^\s*-?\s*\d+\s*/\s*\d+\s*-?\s*$")
_CLAUSE_START = re.compile(
    r"^\s*(?:제\s*\d+\s*조|\d{1,2}\s*[.)](?!\d)|[①-⑳]|[가-하]\s*[.)]\s|[-•※▶■□]\s)"
)
# 번호 없이 항목 이름으로 시작하는 목록 줄. 앞 문장에 이미 금액이 있으면 새 문장이다
_ITEM_START = re.compile(rf"^\s*(?:월\s*)?(?:{_RENT_NAME}|{_MGMT_NAME}|보증금)")
_SENTENCE_BREAK = re.compile(r"(?<=다[.。])")


@dataclass(frozen=True)
class _Sentence:
    text: str
    starts: tuple[tuple[int, Position], ...]  # (text 안에서 조각이 시작하는 위치, 쪽·줄)

    def position_at(self, index: int) -> Position:
        return [position for start, position in self.starts if start <= index][-1]


def _sentences(lines: Mapping[Position, str]) -> list[_Sentence]:
    result: list[_Sentence] = []
    parts: list[tuple[str, Position]] = []

    def flush() -> None:
        if not parts:
            return
        text, starts = "", []
        for piece, position in parts:
            if text:
                text += " "
            starts.append((len(text), position))
            text += piece
        result.append(_Sentence(text, tuple(starts)))
        parts.clear()

    for position, line in lines.items():
        if not line.strip() or _PAGE_FOOTER.match(line):
            continue
        if _CLAUSE_START.match(line) or (
            _ITEM_START.match(line) and any("원" in piece for piece, _ in parts)
        ):
            flush()
        for piece in _SENTENCE_BREAK.split(line):
            piece = piece.strip()
            if not piece:
                continue
            parts.append((piece, position))
            if piece.endswith(("다.", "다。")):
                flush()
    flush()
    return result


def _price_position(target: str, sentences: list[_Sentence]) -> Position | None:
    """항목의 약정 금액이 적힌 줄. 없거나 서로 다른 금액이 여럿이면 None."""
    found: dict[int, Position] = {}
    for sentence in sentences:
        for match in _AMOUNTS[target].finditer(sentence.text):
            if _OTHER_MONEY_BEFORE.search(sentence.text[: match.start()]):
                continue
            if _NOT_THE_PRICE_AFTER.match(sentence.text[match.end() :]):
                continue
            value = int(match["amount"].replace(",", "")) * (10_000 if match["unit"] else 1)
            if value:
                found.setdefault(value, sentence.position_at(match.start("amount")))
    return next(iter(found.values())) if len(found) == 1 else None


def unclear_vat_positions(lines: Mapping[Position, str]) -> dict[str, Position]:
    """부가세 포함 여부를 알 수 없는 항목("rent", "management_fee")과 금액이 적힌 줄.

    lines 는 쪽·줄 순서여야 한다.
    """
    sentences = _sentences(lines)
    known: set[str] = set()
    for sentence in sentences:
        if not _VAT.search(sentence.text):
            continue
        named = {target for target, word in _NAMES.items() if word.search(sentence.text)}
        if _ALL_AMOUNTS.search(sentence.text) or not named:
            return {}  # 전체에 적용하거나 적용 범위를 알 수 없다
        known |= named
    positions = {
        target: _price_position(target, sentences) for target in _AMOUNTS if target not in known
    }
    return {target: position for target, position in positions.items() if position is not None}
