"""계약서 분석 평가의 읽기·채점 시험. 직접 만든 데이터만 쓰고 네트워크를 쓰지 않는다."""

import asyncio
import csv
import json

import pytest

from ai_core.contract import analysis_eval as ev
from ai_core.contract import extract
from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.masking import MaskingError
from ai_core.contract.ocr import ERROR_SERVICE_UNAVAILABLE, OcrPage
from ai_core.contract.ocr_fake import FakeOcrClient
from ai_core.contract.pii_detect import PiiDetectionError

PHONE = "010-0000-1234"
RISK_SENTENCE = "임차인이 기간 중에 해지하면 남은 기간의 차임 전부를 위약금으로 낸다."
OTHER_SENTENCE = "임차인은 시설을 모두 철거하고 신축 상태로 되돌려 놓아야 한다."
DEPOSIT_SENTENCE = "보증금은 금 12,000,000원으로 한다."
LINES = ("시험용 가상 문서", f"연락처: {PHONE}", RISK_SENTENCE, DEPOSIT_SENTENCE)
TERMINATION = {
    "allowed": True,
    "penalty_amount": 0,
    "notice_months": None,
    "penalty_covers_remaining_rent": True,
}
GOLD_TERMS = {key: "" for key in extract.TERM_KEYS} | {
    "deposit": "12000000",
    "start_date": "2027-01-01",
    "early_termination": json.dumps(TERMINATION),
    "restoration": json.dumps({"scope": "설치 시설 철거", "estimated_cost": None}),
}


def write_terms(root, rows):
    write_csv(root / "terms.csv", ["contract_id", "term_key", "value"], rows)


def term_rows(**changes):
    return [["T1", key, value] for key, value in (GOLD_TERMS | changes).items()]


OTHER_SPLIT_MARK = "다른쪽표식"


def run(coro):
    return asyncio.run(coro)


def write_csv(path, header, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(header)
        writer.writerows(rows)


@pytest.fixture
def root(tmp_path):
    write_csv(tmp_path / "contracts.csv", ["contract_id", "split"], [["T1", "dev"], ["T2", "eval"]])
    # eval 행은 일부러 잘못된 값이다. dev 를 읽을 때 검사하거나 담으면 시험이 깨진다
    write_csv(
        tmp_path / "pii.csv",
        ["contract_id", "pii_type", "fake_value"],
        [["T1", "phone", PHONE], ["T2", "모르는종류", OTHER_SPLIT_MARK]],
    )
    write_csv(
        tmp_path / "findings.csv",
        ["contract_id", "rule_id", "evidence_text"],
        [["T1", "R01", RISK_SENTENCE], ["T2", "R99", OTHER_SPLIT_MARK]],
    )
    write_terms(
        tmp_path,
        [
            *term_rows(),
            ["T1", "management_fee_vat_included", "true"],
            ["T2", "모르는항목", OTHER_SPLIT_MARK],
        ],
    )
    (tmp_path / "pdf").mkdir()
    (tmp_path / "pdf" / "T1.pdf").write_bytes(b"fake-pdf")  # T2.pdf 는 없다
    return tmp_path


def test_load_keeps_only_requested_split(root):
    [contract] = ev.load_contracts(root, "dev")
    assert contract.contract_id == "T1"
    assert [p.value for p in contract.pii] == [PHONE]
    assert [f.rule_id for f in contract.findings] == ["R01"]
    assert PHONE not in repr(contract) and RISK_SENTENCE not in repr(contract)


def test_load_rejects_bad_rows_of_requested_split_without_content(root):
    with pytest.raises(ValueError) as caught:
        ev.load_contracts(root, "eval")
    assert OTHER_SPLIT_MARK not in str(caught.value)


def test_data_fingerprint_changes_with_gold(root):
    before = ev.data_sha256(ev.load_contracts(root, "dev"))
    assert before == ev.data_sha256(ev.load_contracts(root, "dev"))
    write_csv(
        root / "findings.csv",
        ["contract_id", "rule_id", "evidence_text"],
        [["T1", "R02", RISK_SENTENCE]],
    )
    assert before != ev.data_sha256(ev.load_contracts(root, "dev"))


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        (RISK_SENTENCE, True),
        (f"② {RISK_SENTENCE}", True),  # 번호가 붙은 줄
        ("임차인이 기간 중에 해지하면 남은 기간의", True),  # 나뉜 앞줄
        ("차임 전부를 위약금으로 낸다.", True),  # 나뉜 뒷줄
        ("임차인이기간중에해지하면남은기간의차임전부를위약금으로낸다", True),  # 띄어쓰기 차이
        (OTHER_SENTENCE, False),
        ("낸다.", False),  # 너무 짧아 어느 문장인지 모른다
        ("임차인이 관리비를 매월 말일에 낸다.", False),
    ],
)
def test_lines_match(line, expected):
    assert ev.lines_match(line, RISK_SENTENCE) is expected


def finding(rule_id, text, line=1):
    return ev.risk.Finding(rule_id, "high", text, 1, line, "이유", (), "질문", 0.9)


def test_match_counts_duplicates_wrong_rule_and_missed():
    gold = [ev.GoldFinding("R01", RISK_SENTENCE), ev.GoldFinding("R02", OTHER_SENTENCE)]
    match = ev.match_findings(
        gold,
        [
            finding("R01", "임차인이 기간 중에 해지하면 남은 기간의", 1),
            finding("R01", "차임 전부를 위약금으로 낸다.", 2),
            finding("R03", OTHER_SENTENCE, 3),  # 줄은 맞고 규칙이 다름
        ],
    )
    assert [f.rule_id for f in match.matched] == ["R01"]
    assert [f.rule_id for f in match.missed] == ["R02"]
    assert [f.rule_id for f in match.wrong] == ["R03"]
    assert match.duplicates == 1


HEAD = "임차인이 기간 중에 해지하면 남은 기간의 차임 전부를 위약금으로"


def test_short_tail_right_after_matched_line_is_duplicate():
    gold = [ev.GoldFinding("R01", RISK_SENTENCE)]
    # 순서를 바꿔 넣어도 줄 번호 순서로 본다
    match = ev.match_findings(gold, [finding("R01", "낸다.", 4), finding("R01", HEAD, 3)])
    assert (len(match.matched), match.duplicates, len(match.wrong)) == (1, 1, 0)


@pytest.mark.parametrize(
    "tail",
    [
        finding("R01", "낸다.", 5),  # 바로 다음 줄이 아님
        finding("R02", "낸다.", 4),  # 규칙이 다름
        finding("R01", "한다.", 4),  # 정답 문장의 끝이 아님
        finding("R01", ".", 4),  # 글자가 없음
    ],
)
def test_other_short_lines_stay_wrong(tail):
    gold = [ev.GoldFinding("R01", RISK_SENTENCE)]
    match = ev.match_findings(gold, [finding("R01", HEAD, 3), tail])
    assert (match.duplicates, len(match.wrong)) == (0, 1)


def test_short_tail_on_next_page_or_alone_is_wrong():
    gold = [ev.GoldFinding("R01", RISK_SENTENCE)]
    alone = ev.match_findings(gold, [finding("R01", "낸다.", 4)])
    assert (len(alone.matched), len(alone.wrong)) == (0, 1)
    other_page = ev.risk.Finding("R01", "high", "낸다.", 2, 4, "이유", (), "질문", 0.9)
    match = ev.match_findings(gold, [finding("R01", HEAD, 3), other_page])
    assert (match.duplicates, len(match.wrong)) == (0, 1)


def test_one_prediction_does_not_cover_two_gold_items():
    gold = [ev.GoldFinding("R01", RISK_SENTENCE)] * 2
    match = ev.match_findings(gold, [finding("R01", RISK_SENTENCE)])
    assert (len(match.matched), len(match.missed)) == (1, 1)


class FakeDetector:
    def __init__(self, error=None):
        self.error = error

    async def detect(self, texts):
        if self.error:
            raise self.error
        return [[] for _ in texts]


RISK_ANSWER = json.dumps(
    {"findings": [{"rule_id": "R01", "page": 1, "line": 3, "confidence": 0.9}]}
)


def term_item(value, line):
    return {"value": value, "page": 1, "line": line, "confidence": 0.9}


TERM_ANSWER = json.dumps(
    {
        "terms": {
            "deposit": term_item(12_000_000, 4),
            "early_termination": term_item(
                {**TERMINATION, "penalty_amount": None, "penalty_covers_remaining_rent": False}, 3
            ),
            "restoration": term_item({"scope": "시설 철거", "estimated_cost": None}, 3),
        }
    }
)


def llm_client(risk_answer=RISK_ANSWER, term_answer=TERM_ANSWER):
    def respond(system, user):
        return term_answer if system == extract.SYSTEM_PROMPT else risk_answer

    return FakeLlmClient(respond)


def outcome(root, *, ocr=None, detector=None, llm=None):
    [contract] = ev.load_contracts(root, "dev")
    return run(
        ev.run_contract(
            contract,
            ocr or FakeOcrClient((OcrPage(1, LINES, 0.99),)),
            detector or FakeDetector(),
            llm or llm_client(),
        )
    )


def test_pipeline_scores_and_sends_only_masked_text(root):
    llm = llm_client()
    ocr = FakeOcrClient((OcrPage(1, LINES, 0.99),))
    result = ev.report([outcome(root, ocr=ocr, llm=llm)])
    assert len(llm.calls) == 2 and all(PHONE not in user for _, user in llm.calls)
    assert not ocr.stored  # 보관분 삭제
    assert result["failures"] == {}
    assert (result["risks"]["tp"], result["risks"]["fp"], result["risks"]["fn"]) == (1, 0, 0)
    assert result["risks"]["recall"] == result["risks"]["precision"] == 1.0
    assert result["risks"]["by_rule"]["R02"]["recall"] is None
    assert (result["masking"]["total"], result["masking"]["missed"]) == (1, 0)
    assert result["masking"]["not_in_ocr"] == 0
    shown = json.dumps(result, ensure_ascii=False)
    assert "T1" not in shown and PHONE not in shown and RISK_SENTENCE not in shown


@pytest.mark.parametrize(
    ("kwargs", "failures"),
    [
        (
            {"ocr": FakeOcrClient(wait_error=ERROR_SERVICE_UNAVAILABLE)},
            {"ocr:service_unavailable": 1},
        ),
        (
            {"detector": FakeDetector(PiiDetectionError("http_503"))},
            {"masking:masking_failed": 1},
        ),
        (
            {"llm": FakeLlmClient(error=True)},
            {"analysis:llm_failed": 1, "extraction:llm_failed": 1},
        ),
    ],
)
def test_failed_stage_counts_gold_as_missed(root, kwargs, failures):
    scored = ev.report([outcome(root, **kwargs)])
    assert scored["failures"] == failures
    assert (scored["risks"]["fn"], scored["risks"]["recall"]) == (1, 0.0)
    assert scored["risks"]["precision"] is None
    fields = scored["terms"]["fields"]
    assert (fields["deposit"]["blank"], fields["deposit"]["accuracy"]) == (1, 0.0)
    # 실패해서 빈 것은 빈 정답을 잘 비운 것으로 치지 않는다
    assert fields["monthly_rent"]["gold_blank"] == 1
    assert fields["monthly_rent"]["kept_blank"] == 0


def test_one_llm_task_failing_does_not_affect_the_other(root):
    scored = ev.report([outcome(root, llm=llm_client(term_answer="JSON 아님"))])
    assert scored["failures"] == {"extraction:invalid_response": 1}
    assert scored["risks"]["tp"] == 1
    scored = ev.report([outcome(root, llm=llm_client(risk_answer="JSON 아님"))])
    assert scored["failures"] == {"analysis:invalid_response": 1}
    assert scored["terms"]["fields"]["deposit"]["correct"] == 1


def test_terms_are_scored_field_by_field(root):
    scored = ev.report([outcome(root)])["terms"]
    fields = scored["fields"]

    def row(name):
        r = fields[name]
        return (r["gold"], r["correct"], r["wrong"], r["blank"])

    assert row("deposit") == (1, 1, 0, 0)
    assert row("start_date") == (1, 0, 0, 1)
    assert row("early_termination.allowed") == (1, 1, 0, 0)
    assert row("early_termination.penalty_amount") == (1, 0, 0, 1)  # 0 도 값이 있는 정답
    assert row("early_termination.penalty_covers_remaining_rent") == (1, 0, 1, 0)
    assert fields["early_termination.notice_months"]["kept_blank"] == 1
    assert fields["monthly_rent"]["accuracy"] is None
    assert "restoration.scope" not in fields
    assert "management_fee_vat_included" not in fields
    assert scored["unscored_text"]["restoration.scope"] == {
        "gold": 1,
        "filled": 1,
        "gold_blank": 0,
        "filled_when_blank": 0,
    }


def test_filled_value_for_blank_gold_is_reported(root):
    write_terms(root, term_rows(deposit=""))
    row = ev.report([outcome(root)])["terms"]["fields"]["deposit"]
    assert (row["gold"], row["gold_blank"], row["filled_when_blank"]) == (0, 1, 1)


@pytest.mark.parametrize(
    ("gold", "predicted", "same"),
    [
        (0, 0.0, True),
        (0.05, 0.05, True),
        (0.05, 0.5, False),
        (True, 1, False),
        (0, False, False),
        (False, False, True),
        ("2027-01-01", "2027-01-01", True),
        ("2027-01-01", "2027-01-02", False),
        (1, "1", False),
    ],
)
def test_same_value(gold, predicted, same):
    assert ev.same_value(gold, predicted) is same


@pytest.mark.parametrize(
    "rows",
    [
        term_rows()[:-1],  # 빠진 항목
        [*term_rows(), term_rows()[0]],  # 겹친 항목
        term_rows(deposit=OTHER_SPLIT_MARK),
        term_rows(early_termination='{"allowed": true}'),
    ],
)
def test_load_rejects_bad_gold_terms_without_content(root, rows):
    write_terms(root, rows)
    with pytest.raises(ValueError) as caught:
        ev.load_contracts(root, "dev")
    assert OTHER_SPLIT_MARK not in str(caught.value)


def test_masking_failure_does_not_call_llm(root):
    llm = llm_client()
    result = outcome(root, detector=FakeDetector(PiiDetectionError("http_503")), llm=llm)
    assert isinstance(result.masked, MaskingError)
    assert llm.calls == []
    assert ev.report([result])["masking"]["stopped_documents"] == 1


def test_reports_gold_pii_that_ocr_read_differently(root):
    lines = ("시험용 가상 문서", "연락처: O1O-OOOO-1Z34", RISK_SENTENCE)
    result = outcome(root, ocr=FakeOcrClient((OcrPage(1, lines, 0.5),)))
    assert ev.report([result])["masking"]["not_in_ocr"] == 1


def test_punctuation_difference_in_ocr_is_reported_not_hidden(root):
    address = "가상구 예시로 1, 101호"
    write_csv(
        root / "pii.csv", ["contract_id", "pii_type", "fake_value"], [["T1", "address", address]]
    )
    lines = ("가상구 예시로 1 101호", RISK_SENTENCE)  # OCR 이 쉼표를 놓쳤다
    masking = ev.report([outcome(root, ocr=FakeOcrClient((OcrPage(1, lines, 0.9),)))])["masking"]
    assert masking["missed"] == 0
    assert masking["not_in_ocr"] == 1


def test_details_list_mistakes_without_pii(root):
    result = outcome(root, llm=llm_client(risk_answer='{"findings": []}'))
    [item] = ev.details([result])
    assert "early_termination.penalty_amount" in [m["field"] for m in item["wrong_terms"]]
    shown = json.dumps(item, ensure_ascii=False)
    assert RISK_SENTENCE in shown and PHONE not in shown


@pytest.mark.parametrize(
    ("extra", "dirty"),
    [([], ""), (["--frozen", "--details", "d.json"], ""), (["--frozen"], " M x.py")],
)
def test_eval_is_blocked_before_reading_data(tmp_path, monkeypatch, extra, dirty):
    def forbidden(*args):
        raise AssertionError("데이터를 읽으면 안 된다")

    monkeypatch.setattr(ev, "load_contracts", forbidden)
    monkeypatch.setattr(ev, "_git", lambda *args: dirty)
    out = str(tmp_path / "eval.json")
    with pytest.raises(SystemExit) as caught:
        ev.main(["--split", "eval", "--out", out, *extra])
    assert caught.value.code == 2


def test_eval_does_not_overwrite_result(tmp_path, monkeypatch):
    monkeypatch.setattr(ev, "_git", lambda *args: "")
    out = tmp_path / "eval.json"
    out.write_text("{}")
    with pytest.raises(SystemExit):
        ev.main(["--split", "eval", "--frozen", "--out", str(out)])
    assert out.read_text() == "{}"
