"""LLM 이 고른 줄을 코드로 다시 거르는 규칙 (SCRUM-268).

LLM 은 프롬프트의 제외 규칙과 예외 문장을 항상 지키지는 않는다. 실제 가상 계약서에서
"임대료는 처음 정한 금액으로 고정한다"가 월세 인상(R03)으로, 금액·기간·당사자만 적은 줄이
`추가 확인 항목`으로 나갔다. 여기서는 그런 줄을 코드로 버린다.

- `is_plain_line`: `추가 확인 항목` 으로 낼 필요가 없는 줄. 금액·기간·당사자·날짜·표제 줄과,
  R01–R08 이 판단하는 주제의 줄이다.
- `is_exempt`: 규칙이 위험하다고 보는 내용의 반대를 적은 줄(예: 인상하지 않는다, 권리금 회수를
  보장한다). 임대인이 마음대로 바꿀 수 있다는 말이 함께 있으면 면제하지 않는다.

**애매하면 버리지 않는다** 는 쪽이 아니라 "분명할 때만 버린다"는 쪽이다. 표현이 낯설면 줄을
그대로 두어 LLM 의 판단에 맡긴다. 마스킹한 글만 보며 글은 로그에 남기지 않는다 (R10).
한계: 한글 숫자 금액, 낯선 표현, 한 줄에 여러 주제가 섞인 줄은 걸러 내지 못한다.
"""

import re

_NUMBER = r"(?:\d{1,2}\s*[.)]\s*|제\s*\d+\s*조(?:\s*의\s*\d+)?\s*|\(\d{1,2}\)\s*|[①-⑳]\s*)?"
_LABEL = rf"^\s*{_NUMBER}[(\[]?\s*(?P<label>[가-힣 ·]{{1,12}}?)\s*[)\]]?\s*[:：]"

# '이름: 값' 꼴에서 이름이 다음과 같으면 조건만 적은 줄이다
_CONDITION_LABELS = frozenset(
    {
        "목적물",
        "용도",
        "보증금",
        "월 임대료",
        "임대료",
        "월 차임",
        "차임",
        "월세",
        "기간",
        "계약기간",
        "계약 기간",
        "임대차 기간",
        "관리비",
        "지급일",
        "임대료 지급",
    }
)
# R01–R08 이 판단하는 주제의 이름. 이 이름이 붙은 줄은 `추가 확인 항목` 이 아니다
_TOPIC_LABELS = frozenset(
    {
        "중도해지",
        "해지",
        "위약금",
        "반환",
        "원상복구",
        "수리",
        "수선",
        "보수",
        "임대료 고정",
        "차임 고정",
        "임대료 인상",
        "차임 인상",
        "월세 인상",
        "인상",
        "권리금",
        "갱신",
        "계약갱신",
        "영업신고",
        "인허가",
        "업종",
        "간판",
        "시설",
    }
)
# 이름이 없어도 이 말이 있으면 R01–R08·부가세 주제다 (law_review 프롬프트가 제외하는 주제)
_TOPIC_WORDS = re.compile(
    r"원상\s*복구|권리금|계약\s*갱신|갱신\s*요구|관리비|위약금|중도\s*해지|부가\s*(?:가치)?\s*세|VAT"
)
# 조건 줄이어도 이 말이 있으면 부담을 정한 문장일 수 있어 남긴다
_BURDEN = re.compile(r"연체|이자|지연|몰취|손해|포기|책임|면제|불이익|위약|청구|공제|차감")

_PARTY = re.compile(
    r"이하\s*[\"“'‘]?\s*[갑을병]\s*[\"”'’]?\s*\)|\(\s*[갑을]\s*\)|주민\s*등록\s*번호|전화|계좌|예금주|"
    r"^\s*(?:주소|성명|연락처)\b"
)
_DATE_ONLY = re.compile(r"^\s*\d{4}\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일\s*$")
_PREAMBLE = re.compile(r"(?:다음|아래)\s*(?:과|와)?\s*같이\s*(?:[가-힣 ]{0,10})?(?:합의|계약|약정)")
# 마스킹 표시만 있는 줄: "[주소1]", "[이름1] [이름2]"
_MASK_ONLY = re.compile(r"^\W*(?:\[[^\]]{1,20}\]\W*)+$")
# 대괄호·괄호로 감싼 제목 줄: "[임차 상가건물의 표시]", "【특약사항】"
_BRACKET_HEADING = re.compile(r"^\s*[\[(【<《][^\])】>》]{1,30}[\])】>》]\s*$")
# 문장으로 끝맺음한 줄: "…없다", "…한다.", "…바랍니다", "…요"
_SENTENCE_END = re.compile(r"(?:다|요|임|함|음|됨)[.。]?\s*$|[.。]\s*$")
# 서식의 칸 이름이나 값만 적은 짧은 줄("소재지", "지목 대 면적 62.4 m2")은 문장이 아니다
MAX_FORM_FRAGMENT_CHARS = 20
_TITLE = re.compile(r"^[\W\s]*[가-힣 ]{0,20}계약서\s*(?:\(.*\))?\W*$")


def _label(text: str) -> str | None:
    match = re.match(_LABEL, text)
    return re.sub(r"\s+", " ", match["label"]).strip() if match else None


def _is_form_fragment(text: str) -> bool:
    """서식의 제목·칸 이름·마스킹 표시·값만 있는 줄. 문장이 아니라 판정할 특약이 아니다."""
    plain = text.strip()
    if _MASK_ONLY.match(plain) or _BRACKET_HEADING.match(plain):
        return True
    return len(plain) <= MAX_FORM_FRAGMENT_CHARS and _SENTENCE_END.search(plain) is None


def is_boilerplate_line(text: str) -> bool:
    """판정할 특약이 아닌 줄이면 True. 당사자·날짜·표제·금액이나 기간만 적은 조건 줄이다.

    R01–R08 주제 줄은 판정 대상이므로 여기서 걸러 내지 않는다.
    """
    if not text.strip():
        return True
    if (
        _DATE_ONLY.match(text)
        or _PREAMBLE.search(text)
        or _TITLE.match(text)
        or _PARTY.search(text)
        or _is_form_fragment(text)
    ):
        return True
    return _label(text) in _CONDITION_LABELS and not _BURDEN.search(text)


def is_plain_line(text: str) -> bool:
    """`추가 확인 항목` 으로 내지 않을 줄이면 True. 판정할 특약이 아닌 줄과 R01–R08 주제 줄."""
    if is_boilerplate_line(text) or _label(text) in _TOPIC_LABELS:
        return True
    return bool(_TOPIC_WORDS.search(text)) and not _BURDEN.search(text)


# 임대인이 마음대로 정한다는 뜻의 말. 있으면 면제하지 않는다
_DISCRETION = re.compile(
    r"임의|일방|마음대로|재량|언제든|추가\s*(?:로)?\s*(?:부과|청구)|별도\s*청구|조정할"
)

_REMAINING = re.compile(r"남은|잔여|나머지|잔존")
_RENT = r"(?:임대료|차임|월세|월\s*임대료)"
_EXEMPT: dict[str, tuple[re.Pattern[str], ...]] = {
    # 인상하지 않거나 처음 금액으로 고정한다
    "R03": (
        re.compile(rf"{_RENT}[^.。]{{0,20}}(?:처음\s*정한\s*금액|동일(?:한\s*금액)?|변동\s*없이)"),
        re.compile(rf"{_RENT}[^.。]{{0,20}}고정\s*(?:한다|된다|함)"),
        re.compile(r"(?:인상|증액)(?:하지|할\s*수\s*없|없)"),
    ),
    # 관리비를 받지 않는다, 금액과 포함 항목을 적었다
    "R04": (
        re.compile(r"관리비[^.。]{0,10}(?:받지|걷지|없다|없음)"),
        re.compile(r"관리비[^.。]{0,12}\d[\d,]*\s*(?:만\s*)?원.{0,60}?포함\s*(?:한다|됨)"),
    ),
    # 신규 임차인을 정당한 사유 없이 거절하지 않는다
    "R05": (re.compile(r"정당한\s*사유\s*없이[^.。]{0,30}거절하지\s*않"),),
    # 상가건물 임대차보호법에서 정한 바에 따른다
    "R06": (re.compile(r"상가건물\s*임대차\s*보호법[^.。]{0,12}(?:정한\s*바|따른다|따라)"),),
    # 인도받을 때의 상태로 돌리고 자연 마모는 두는 원상복구
    "R02": (
        re.compile(
            r"(?:인도\s*받을|인수|입점)\s*(?:당시|때)(?:의)?\s*상태.{0,80}?"
            r"(?:마모|노후)[^.。]{0,20}(?:그대로\s*둔다|제외|포함하지\s*않|책임지지\s*않)"
        ),
    ),
    # 임차인 책임은 작은 수리와 잘못으로 생긴 파손, 구조 부분은 임대인
    "R07": (
        re.compile(
            r"(?:뼈대|지붕|수도관|전기\s*간선|구조|주요\s*부분)[^.。]{0,40}"
            r"(?:갑|임대인)(?:이|은)\s*(?:직접\s*)?(?:고친다|수선한다|부담한다)"
        ),
    ),
    # 위약금이 월세 3개월분 이하 (R01 판단 기준)
    "R01": (re.compile(rf"위약금[^.。]{{0,20}}{_RENT}\s*[1-3]\s*개월\s*분"),),
}


def is_exempt(rule_id: str, text: str) -> bool:
    """규칙이 찾는 위험의 반대를 분명히 적은 줄이면 True. 임의로 바꾼다는 말이 있으면 False."""
    patterns = _EXEMPT.get(rule_id)
    if not patterns or _DISCRETION.search(text):
        return False
    if rule_id == "R01" and _REMAINING.search(text):
        return False  # 위약금과 함께 남은 월세를 내게 하면 R01 이다
    return any(pattern.search(text) for pattern in patterns)
