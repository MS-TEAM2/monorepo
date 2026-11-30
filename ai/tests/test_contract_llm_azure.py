"""Azure OpenAI 호출 시험. 위쪽은 send_request 를 바꿔 끼워 네트워크를 쓰지 않는다.

맨 아래 실제 서비스 시험은 AZURE_OPENAI_ENDPOINT·AZURE_OPENAI_DEPLOYMENT·OPENAI_LIVE=1 이 모두 있을
때만 돈다 (CI 는 건너뜀). 여기서 직접 만든 가상 문장만 보낸다.
"""

import asyncio
import json
import logging
import os

import pytest
from azure.core.exceptions import ServiceRequestError

from ai_core.contract import llm_azure
from ai_core.contract.extract import extract_terms
from ai_core.contract.llm_azure import AzureOpenAiClient, LlmError
from ai_core.contract.masking import mask_pages
from ai_core.contract.risk import analyze_risks

REQUEST_MARK = "요청표식-7f3a"
RESPONSE_MARK = "응답표식-9c1d"


def run(coro):
    return asyncio.run(coro)


class FakeCredential:
    async def get_token(self, *scopes, **kwargs):  # 호출되지 않는다
        raise AssertionError


class FakeResponse:
    def __init__(self, status, body=None, headers=None):
        self.status_code = status
        self.headers = headers or {}
        self._body = body

    async def read(self):
        raise AssertionError("본문을 다시 읽으면 안 된다")

    def json(self):
        if isinstance(self._body, str):
            return json.loads(self._body)
        return self._body


def answer(content='{"terms": {}}', finish_reason="stop", **message):
    return {
        "choices": [{"finish_reason": finish_reason, "message": {"content": content, **message}}]
    }


def with_responses(responses, **kwargs):
    """responses 의 항목은 FakeResponse, 던질 예외, 또는 'hang'(응답 없음)이다."""
    kwargs.setdefault("retry_delays", (0, 0))
    client = AzureOpenAiClient(
        "https://example.invalid/", "test-deployment", FakeCredential(), **kwargs
    )
    sent = []

    async def send_request(request):
        sent.append(request)
        item = responses.pop(0)
        if item == "hang":
            await asyncio.Event().wait()
        if isinstance(item, Exception):
            raise item
        return item

    client._client.send_request = send_request
    return client, sent


def call(client):
    return run(client.complete("JSON 으로 답한다", REQUEST_MARK))


def test_success_returns_content_and_sends_expected_request():
    client, sent = with_responses([FakeResponse(200, answer('{"a": 1}'))])
    assert call(client) == '{"a": 1}'
    assert sent[0].method == "POST"
    assert sent[0].url == "https://example.invalid/openai/v1/chat/completions"
    assert json.loads(sent[0].content) == {
        "model": "test-deployment",
        "messages": [
            {"role": "system", "content": "JSON 으로 답한다"},
            {"role": "user", "content": REQUEST_MARK},
        ],
        "response_format": {"type": "json_object"},
        "store": False,
    }


@pytest.mark.parametrize("status", llm_azure.RETRY_STATUSES)
def test_retries_then_succeeds(status):
    client, sent = with_responses([FakeResponse(status), FakeResponse(200, answer())])
    assert call(client) == '{"terms": {}}'
    assert len(sent) == 2


def test_connection_error_is_retried():
    client, sent = with_responses([ServiceRequestError("x"), FakeResponse(200, answer())])
    assert call(client) == '{"terms": {}}'
    assert len(sent) == 2


@pytest.mark.parametrize(
    ("failure", "code"),
    [(FakeResponse(429), "http_429"), (ServiceRequestError("x"), "unavailable")],
)
def test_gives_up_after_retries(failure, code):
    client, sent = with_responses([failure] * 3)
    with pytest.raises(LlmError) as caught:
        call(client)
    assert caught.value.code == code
    assert len(sent) == 3


@pytest.mark.parametrize("status", [400, 401, 403, 404, 501])
def test_other_errors_are_not_retried(status):
    client, sent = with_responses([FakeResponse(status, {"error": {"code": "other"}})])
    with pytest.raises(LlmError) as caught:
        call(client)
    assert caught.value.code == f"http_{status}"
    assert len(sent) == 1


def test_timeout_is_retried_then_unavailable():
    client, sent = with_responses(["hang"] * 3, timeout=0.01)
    with pytest.raises(LlmError) as caught:
        call(client)
    assert caught.value.code == "unavailable"
    assert len(sent) == 3


@pytest.mark.parametrize(
    ("header", "waited"),
    [
        ("7", 7.0),
        ("999", llm_azure.MAX_RETRY_AFTER_SECONDS),
        ("1", 2.0),  # 정해 둔 간격보다 짧으면 정해 둔 간격
        ("-3", 2.0),
        ("nan", 2.0),
        ("Wed, 21 Oct 2026 07:28:00 GMT", 2.0),
    ],
)
def test_retry_after_is_followed_up_to_limit(monkeypatch, header, waited):
    delays = []

    async def sleep(seconds):
        delays.append(seconds)

    monkeypatch.setattr(llm_azure.asyncio, "sleep", sleep)
    client, _ = with_responses(
        [FakeResponse(429, headers={"Retry-After": header}), FakeResponse(200, answer())],
        retry_delays=(2.0,),
    )
    call(client)
    assert delays == [waited]


@pytest.mark.parametrize(
    ("response", "code"),
    [
        (FakeResponse(200, answer(None)), "empty_response"),
        (FakeResponse(200, answer("  \n")), "empty_response"),
        (FakeResponse(200, answer('{"terms": ', "length")), "truncated"),
        (FakeResponse(200, answer(None, "content_filter")), "content_filtered"),
        (FakeResponse(200, answer(None, refusal="거절")), "content_filtered"),
        (FakeResponse(400, {"error": {"code": "content_filter"}}), "content_filtered"),
        (FakeResponse(200, answer(finish_reason="tool_calls")), "bad_response"),
        (FakeResponse(200, answer(["글 아님"])), "bad_response"),
        (FakeResponse(200, {"choices": []}), "bad_response"),
        (FakeResponse(200, "JSON 아님"), "bad_response"),
    ],
)
def test_unusable_answers_are_errors_without_retry(response, code):
    client, sent = with_responses([response])
    with pytest.raises(LlmError) as caught:
        call(client)
    assert caught.value.code == code
    assert len(sent) == 1


@pytest.mark.parametrize(
    "responses",
    [
        [FakeResponse(400, {"error": {"code": RESPONSE_MARK, "message": REQUEST_MARK}})],
        [FakeResponse(503, {"error": RESPONSE_MARK})] * 3,
        [FakeResponse(200, answer(RESPONSE_MARK, "length"))],
        [FakeResponse(200, answer(None, refusal=RESPONSE_MARK))],
        [FakeResponse(200, RESPONSE_MARK)],
        [ServiceRequestError(f"{REQUEST_MARK} {RESPONSE_MARK}")] * 3,
    ],
)
def test_errors_and_logs_have_no_bodies(caplog, responses):
    caplog.set_level(logging.DEBUG)
    client, _ = with_responses(list(responses))
    with pytest.raises(LlmError) as caught:
        call(client)
    shown = f"{caught.value} {caught.value!r} {caplog.text}"
    assert REQUEST_MARK not in shown
    assert RESPONSE_MARK not in shown
    assert caught.value.__cause__ is None
    assert caught.value.__suppress_context__ or caught.value.__context__ is None


# ---------- 실제 서비스 (직접 만든 가상 문장만 보낸다. 평가 데이터는 쓰지 않는다) ----------

needs_live = pytest.mark.skipif(
    not (
        os.environ.get("OPENAI_LIVE") == "1"
        and os.environ.get(llm_azure.ENDPOINT_ENV)
        and os.environ.get(llm_azure.DEPLOYMENT_ENV)
    ),
    reason="OPENAI_LIVE=1·AZURE_OPENAI_ENDPOINT·AZURE_OPENAI_DEPLOYMENT 가 없음 (실제 호출)",
)

LIVE_PAGES = [
    [
        "시험용 가상 문서",
        "보증금은 금 12,000,000원으로 한다.",
        "월 차임은 금 900,000원으로 한다.",
        "임차인이 기간 중에 해지하면 남은 기간의 차임 전부를 위약금으로 낸다.",
        "차임의 부가가치세는 별도로 한다.",
        "임대차 기간은 2027년 3월 1일부터 2029년 2월 28일까지로 한다.",
        "차임은 매년 5% 인상한다.",
        "임대차가 끝나면 임차인은 설치한 시설을 철거하여 원상으로 회복한다.",
    ]
]


@needs_live
def test_live_extract_and_analyze():
    from azure.identity.aio import DefaultAzureCredential

    masked = mask_pages(LIVE_PAGES)

    async def scenario():
        async with DefaultAzureCredential() as credential:
            async with AzureOpenAiClient(
                os.environ[llm_azure.ENDPOINT_ENV],
                os.environ[llm_azure.DEPLOYMENT_ENV],
                credential,
            ) as llm:
                return await extract_terms(masked, llm), await analyze_risks(masked, llm)

    terms, findings = run(scenario())
    # 연결과 응답 해석만 확인한다. 품질은 SCRUM-141 에서 잰다. 아래는 답을 실제로 해석했는지 보는
    # 최소 확인이다 (빈 JSON 이어도 해석 함수는 성공하기 때문)
    assert terms["deposit"].value == 12_000_000
    assert terms["monthly_rent"].value == 900_000
    assert terms["rent_vat_included"].value is False
    assert terms["start_date"].value == "2027-03-01"
    assert terms["end_date"].value == "2029-02-28"
    assert terms["annual_increase_rate"].value == 0.05
    assert terms["early_termination"].value is not None
    assert terms["restoration"].value["scope"]
    assert any(finding.line_no == 4 for finding in findings)


ZERO_PAGES = [
    [
        "시험용 가상 문서",
        "임대차 중에 임차인은 2개월 전에 알리고 위약금 없이 계약을 해지할 수 있다.",
        "월 차임은 계약기간 동안 인상하지 않는다.",
    ]
]


@needs_live
def test_live_zero_without_digit():
    """숫자 없이 적힌 0 이 실제 답에서도 남는지 확인한다 (SCRUM-221)."""
    from azure.identity.aio import DefaultAzureCredential

    masked = mask_pages(ZERO_PAGES)

    async def scenario():
        async with DefaultAzureCredential() as credential:
            async with AzureOpenAiClient(
                os.environ[llm_azure.ENDPOINT_ENV],
                os.environ[llm_azure.DEPLOYMENT_ENV],
                credential,
            ) as llm:
                return await extract_terms(masked, llm)

    terms = run(scenario())
    assert terms["early_termination"].value["penalty_amount"] == 0
    assert terms["annual_increase_rate"].value == 0


# 판정 기준의 예문과 평가 데이터를 베끼지 않고 직접 만든 문장
RULE_PAGES = [
    [
        "시험용 가상 문서",
        "매달 가게를 빌려 쓰는 값은 이백십만 원으로 정한다.",
        "별도의 관리비는 걷지 않는다.",
        "약정한 햇수를 채우기 전에는 임차인이 먼저 이 계약을 끝낼 수 없다.",
        "점포의 어떤 고장에 대해서도 건물주는 고쳐 줄 책임이 전혀 없다.",
        "관청이 영업을 허락하지 않아도 임차인은 약정을 무를 수 없고 낸 돈도 돌려받지 못한다.",
        "형광등이나 문손잡이처럼 닳는 부품은 임차인이 갈고 지붕과 기둥은 건물주가 고친다.",
        "건물주는 임차인에게 권리금 명목의 돈을 주지 않는다.",
        "바깥 간판은 옥외광고물 법령의 표시 기준에 맞추어 단다.",
    ]
]
# 줄 번호 → 기대 규칙 / 아무 규칙도 나오면 안 되는 줄
RULE_EXPECTED = {4: "R01", 5: "R07", 6: "R08"}
RULE_CLEAN_LINES = (2, 3, 7, 8, 9)


@needs_live
def test_live_risk_rules():
    """맞춘 규칙 정의가 실제 답에서 쓰이는지 확인한다 (SCRUM-227). 품질은 SCRUM-141 에서 잰다."""
    from azure.identity.aio import DefaultAzureCredential

    masked = mask_pages(RULE_PAGES)

    async def scenario():
        async with DefaultAzureCredential() as credential:
            async with AzureOpenAiClient(
                os.environ[llm_azure.ENDPOINT_ENV],
                os.environ[llm_azure.DEPLOYMENT_ENV],
                credential,
            ) as llm:
                return await analyze_risks(masked, llm)

    found = {(finding.line_no, finding.rule_id) for finding in run(scenario())}
    assert set(RULE_EXPECTED.items()) <= found
    assert not {line for line, _ in found} & set(RULE_CLEAN_LINES)


# 부가세 불명은 코드가 판단한다(SCRUM-229). LLM 은 부가세만을 이유로 R04 를 내지 않아야 한다.
# 줄 번호는 R04 가 나와야 하는 줄이다
VAT_PAGES = {
    "부가세 말이 없음": (
        [
            "시험용 가상 문서",
            "월세는 매달 2,100,000원을 낸다.",
            "별도의 관리비는 걷지 않는다.",
        ],
        [2],
    ),
    "금액 줄에 적힘": (
        [
            "시험용 가상 문서",
            "월세는 매달 2,100,000원이며 부가가치세를 포함한 금액이다.",
            "별도의 관리비는 걷지 않는다.",
        ],
        [],
    ),
    "다른 줄에 적힘": (
        [
            "시험용 가상 문서",
            "월세는 매달 2,100,000원을 낸다.",
            "별도의 관리비는 걷지 않는다.",
            "이 계약에 적은 모든 금액에는 부가가치세가 들어 있지 않으며 따로 낸다.",
        ],
        [],
    ),
}


# 알려진 한계 (SCRUM-227): 이 문서에서는 "관리비는 걷지 않는다" 줄에 R04 가 가끔 나온다.
# 5회 중 2회였다. 모델이 이유를 답하지 않아 원인은 모른다. 통과해도 해결된 것으로 보지 않는다
_SOMETIMES_FLAGGED = "다른 줄에 적힘"
VAT_CASES = [
    pytest.param(
        case,
        marks=pytest.mark.xfail(
            strict=False, reason="관리비 없음 줄에 R04 가 가끔 나옴 (5회 중 2회)"
        ),
    )
    if case == _SOMETIMES_FLAGGED
    else case
    for case in VAT_PAGES
]


@needs_live
@pytest.mark.parametrize("case", VAT_CASES)
def test_live_vat_r04_lines(case):
    from azure.identity.aio import DefaultAzureCredential

    lines, expected = VAT_PAGES[case]
    masked = mask_pages([lines])

    async def scenario():
        async with DefaultAzureCredential() as credential:
            async with AzureOpenAiClient(
                os.environ[llm_azure.ENDPOINT_ENV],
                os.environ[llm_azure.DEPLOYMENT_ENV],
                credential,
            ) as llm:
                return await analyze_risks(masked, llm)

    assert [finding.line_no for finding in run(scenario()) if finding.rule_id == "R04"] == expected
