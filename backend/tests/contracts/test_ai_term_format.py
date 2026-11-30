"""AI 조건 추출(`ai_core.contract.extract`)의 키·값 형식이 백엔드와 같은지 확인한다 (SCRUM-218).

AI 패키지는 백엔드를 불러오지 않으므로 어긋남은 여기서 잡는다. 가짜 LLM 과 가짜 문장만 쓴다.
"""

import asyncio
import json
from typing import get_args

from ai_core.contract import extract
from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.masking import MaskedContract, MaskedPage
from app.contracts import service
from app.contracts.schemas import TermKey

# 조건마다 (근거 줄, LLM 이 답한 값)
CASES = {
    "deposit": ("보증금 10,000,000,000원", 10_000_000_000),
    "monthly_rent": ("월 차임 1원", 1),
    "management_fee": ("관리비 0원", 0),
    "rent_vat_included": ("부가세 포함", True),
    "start_date": ("2027년 1월 1일부터", "2027-01-01"),
    "end_date": ("2028년 12월 31일까지", "2028-12-31"),
    "annual_increase_rate": ("매년 100% 인상", 1),
    "early_termination": (
        "120개월 전에 알리고 위약금 100원",
        {
            "allowed": None,
            "penalty_amount": 100,
            "notice_months": 120,
            "penalty_covers_remaining_rent": None,
        },
    ),
    "restoration": ("원상복구한다", {"scope": "가" * 500, "estimated_cost": None}),
}


def test_keys_and_limits_match():
    assert extract.TERM_KEYS == service.TERM_KEYS
    assert set(extract.TERM_KEYS) == set(get_args(TermKey))
    assert extract.MAX_AMOUNT == service.MAX_AMOUNT


def test_every_extracted_value_passes_backend_check():
    contract = MaskedContract(
        pages=(MaskedPage(1, tuple(line for line, _ in CASES.values())),), counts={}
    )
    reply = {
        key: {"value": value, "page": 1, "line": number, "confidence": 0.9}
        for number, (key, (_, value)) in enumerate(CASES.items(), start=1)
    }
    llm = FakeLlmClient(json.dumps({"terms": reply}, ensure_ascii=False))

    terms = asyncio.run(extract.extract_terms(contract, llm))

    for key in service.TERM_KEYS:
        assert terms[key].value is not None, key
        assert service.VALUE_CHECKS[key](terms[key].value), key
