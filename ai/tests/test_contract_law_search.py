"""조항 나누기와 조항별 법령 검색 시험. 가짜 클라이언트를 쓰며 여기서 직접 만든 가상 문장만 쓴다."""

import asyncio
import logging

import pytest

from ai_core.contract import law_search
from ai_core.contract.law_search import (
    LawArticle,
    LawHit,
    LawSearchError,
    search_laws,
    split_clauses,
)
from ai_core.contract.law_search_fake import FakeEmbedder, FakeLawSearcher
from ai_core.contract.masking import mask_pages
from ai_core.contract.ocr import OcrDocument, OcrPage

CONTRACT_MARK = "조항표식"


def run(coro):
    return asyncio.run(coro)


def clauses_of(*pages):
    return split_clauses(mask_pages([list(page) for page in pages]))


def hit(name="가상 임대차법", number="1", score=1.0):
    return LawHit(
        LawArticle(
            name,
            number,
            "가상 제목",
            "가상 본문",
            "2026-01-01",
            "https://example.invalid",
            "2026-11-30",
        ),
        score,
    )


def test_article_headings_group_following_lines():
    clauses = clauses_of(
        [
            "가상 상가 계약서",
            "제1조(목적) 가게를 빌려 쓴다.",
            "자세한 내용은 아래와 같다.",
            "제 2 조의2 [수리]",
            "고장은 서로 알린다.",
        ]
    )
    assert [clause.text for clause in clauses] == [
        "가상 상가 계약서",
        "제1조(목적) 가게를 빌려 쓴다.\n자세한 내용은 아래와 같다.",
        "제 2 조의2 [수리]\n고장은 서로 알린다.",
    ]
    assert clauses[1].positions == ((1, 2), (1, 3))


@pytest.mark.parametrize("marker", ["1.", "2)", "(3)", "④"])
def test_numbered_items_start_clauses(marker):
    clauses = clauses_of([f"{marker} 간판은 협의한다.", f"{marker} 열쇠는 두 개를 준다."])
    assert len(clauses) == 2


@pytest.mark.parametrize(
    "line", ["제1조에 따라 정한다.", "제1조의 내용을 따른다.", "1.5배로 한다."]
)
def test_references_and_decimals_do_not_start_clauses(line):
    clauses = clauses_of(["제3조(해지) 해지는 알려야 한다.", line])
    assert len(clauses) == 1


def test_year_at_line_start_does_not_start_clause():
    clauses = clauses_of(["제3조(기간) 기간은 다음과 같다.", "2027. 3. 1.부터 시작한다."])
    assert len(clauses) == 1


def test_without_markers_each_line_is_a_clause():
    clauses = clauses_of(["첫째 줄 약속", "", "둘째 줄 약속"])
    assert [clause.positions for clause in clauses] == [((1, 1),), ((1, 3),)]


@pytest.mark.parametrize("heading", ["[특약사항]", "■ 특약 사항", "특약"])
def test_unnumbered_lines_after_special_heading_are_separate(heading):
    clauses = clauses_of(
        ["제9조(기타) 그 밖은 협의한다.", heading, "반려동물은 안 된다.", "흡연도 안 된다."]
    )
    assert [clause.text for clause in clauses] == [
        "제9조(기타) 그 밖은 협의한다.",
        "반려동물은 안 된다.",
        "흡연도 안 된다.",
    ]


def test_clause_continues_over_page_and_numberless_text_is_dropped():
    clauses = clauses_of(["- 1 -", "제4조(관리) 관리는 함께 한다."], ["남은 내용도 같다."])
    assert len(clauses) == 1
    assert clauses[0].positions == ((1, 2), (2, 1))


def test_long_clause_is_split_at_line_boundary(monkeypatch):
    monkeypatch.setattr(law_search, "MAX_CLAUSE_CHARS", 20)
    clauses = clauses_of(["제1조 가나다라마바", "사아자차카타파하", "거너더러머버서"])
    assert [clause.positions for clause in clauses] == [((1, 1), (1, 2)), ((1, 3),)]


def test_search_links_hits_to_each_clause_in_order():
    contract = mask_pages([["1. 수리는 알려야 한다.", "2. 간판은 협의한다."]])
    embedder = FakeEmbedder()
    searcher = FakeLawSearcher({"수리": [hit(number="1"), hit(number="2"), hit(number="3")]})
    results = run(search_laws(contract, embedder, searcher, top=2))
    assert [result.clause.positions for result in results] == [((1, 1),), ((1, 2),)]
    assert [h.article.article_no for h in results[0].hits] == ["1", "2"]
    assert results[1].hits == ()  # 결과 없음은 오류가 아니다
    assert [query[2] for query in searcher.queries] == [2, 2]
    assert [query[1] for query in searcher.queries] == run(embedder.embed(embedder.batches[0]))


def test_embedding_is_batched(monkeypatch):
    monkeypatch.setattr(law_search, "EMBED_BATCH", 2)
    contract = mask_pages([["가 약속", "나 약속", "다 약속"]])
    embedder = FakeEmbedder()
    run(search_laws(contract, embedder, FakeLawSearcher()))
    assert embedder.batches == [["가 약속", "나 약속"], ["다 약속"]]


def test_only_masked_text_leaves():
    contract = mask_pages([["임차인: 홍길동", "연락처 010-1234-5678 로 알린다."]])
    embedder, searcher = FakeEmbedder(), FakeLawSearcher()
    run(search_laws(contract, embedder, searcher))
    sent = str(embedder.batches) + str([query[0] for query in searcher.queries])
    assert "홍길동" not in sent
    assert "010-1234-5678" not in sent
    assert "[이름1]" in sent


@pytest.mark.parametrize(
    "unmasked",
    [
        "임차인: 홍길동",
        ["임차인: 홍길동"],
        [["임차인: 홍길동"]],
        OcrDocument("r", (OcrPage(1, ("임차인: 홍길동",), 0.9),)),
        None,
    ],
)
def test_unmasked_input_is_rejected_before_anything_is_sent(unmasked):
    embedder, searcher = FakeEmbedder(), FakeLawSearcher()
    with pytest.raises(TypeError) as caught:
        run(search_laws(unmasked, embedder, searcher))
    assert "홍길동" not in str(caught.value)
    assert embedder.batches == []
    assert searcher.queries == []


def test_empty_contract_calls_nothing():
    embedder, searcher = FakeEmbedder(), FakeLawSearcher()
    assert run(search_laws(mask_pages([[]]), embedder, searcher)) == []
    assert embedder.batches == []
    assert searcher.queries == []


@pytest.mark.parametrize(
    ("embedder", "searcher", "code"),
    [
        (FakeEmbedder(error=RuntimeError(CONTRACT_MARK)), FakeLawSearcher(), "embedding_failed"),
        (FakeEmbedder(), FakeLawSearcher(error=RuntimeError(CONTRACT_MARK)), "search_failed"),
        (
            FakeEmbedder(),
            FakeLawSearcher(error=RuntimeError(CONTRACT_MARK), fail_after=1),
            "search_failed",
        ),
    ],
)
def test_failure_raises_without_contract_text(caplog, embedder, searcher, code):
    caplog.set_level(logging.DEBUG)
    contract = mask_pages([[f"1. {CONTRACT_MARK} 하나", f"2. {CONTRACT_MARK} 둘"]])
    with pytest.raises(LawSearchError) as caught:
        run(search_laws(contract, embedder, searcher))
    assert caught.value.code == code
    assert CONTRACT_MARK not in f"{caught.value!r} {caplog.text}"
    assert caught.value.__suppress_context__


def test_wrong_vector_count_is_embedding_failure():
    class ShortEmbedder:
        async def embed(self, texts):
            return []

    with pytest.raises(LawSearchError) as caught:
        run(search_laws(mask_pages([["가 약속"]]), ShortEmbedder(), FakeLawSearcher()))
    assert caught.value.code == "embedding_failed"


def test_repr_and_logs_have_no_contract_text(caplog):
    caplog.set_level(logging.DEBUG)
    contract = mask_pages([[f"1. {CONTRACT_MARK}"]])
    results = run(search_laws(contract, FakeEmbedder(), FakeLawSearcher()))
    assert CONTRACT_MARK not in f"{results!r} {caplog.text}"


class SlowSearcher:
    """늦게 끝나는 검색. 동시에 도는 수와 취소를 기록한다."""

    def __init__(self, *, fail_on: str | None = None):
        self.fail_on = fail_on
        self.running = self.peak = self.started = self.cancelled = 0

    async def search(self, text, vector, top):
        self.started += 1
        self.running += 1
        self.peak = max(self.peak, self.running)
        try:
            if self.fail_on and self.fail_on in text:
                raise RuntimeError
            # 먼저 시작한 것이 늦게 끝나도 결과는 계약서 순서여야 한다
            await asyncio.sleep(0.05 if text.startswith("1.") else 0.01)
        except asyncio.CancelledError:
            self.cancelled += 1
            raise
        finally:
            self.running -= 1
        return [hit(number=text.split(".")[0])]


def numbered(count):
    return mask_pages([[f"{number}. 가상 약속" for number in range(1, count + 1)]])


def test_searches_run_concurrently_up_to_limit_and_keep_order():
    searcher = SlowSearcher()
    results = run(search_laws(numbered(12), FakeEmbedder(), searcher))
    assert searcher.peak == law_search.SEARCH_CONCURRENCY
    assert [result.hits[0].article.article_no for result in results] == [
        str(number) for number in range(1, 13)
    ]


def test_one_failure_cancels_running_searches_and_skips_the_rest():
    searcher = SlowSearcher(fail_on="2.")
    with pytest.raises(LawSearchError):
        run(search_laws(numbered(30), FakeEmbedder(), searcher))
    assert searcher.cancelled > 0
    assert searcher.running == 0
    assert searcher.started < 30


def test_embedding_batches_run_concurrently_and_keep_order(monkeypatch):
    monkeypatch.setattr(law_search, "EMBED_BATCH", 2)

    class Embedder:
        running = peak = 0

        async def embed(self, texts):
            self.running += 1
            self.peak = max(self.peak, self.running)
            await asyncio.sleep(0.05 if texts[0].startswith("1.") else 0.01)
            self.running -= 1
            return [[float(text.split(".")[0])] for text in texts]

    embedder, searcher = Embedder(), FakeLawSearcher()
    run(search_laws(numbered(12), embedder, searcher))
    assert embedder.peak == law_search.EMBED_CONCURRENCY
    sent = {text.split(".")[0]: vector for text, vector, _ in searcher.queries}
    assert sent == {str(number): [float(number)] for number in range(1, 13)}
