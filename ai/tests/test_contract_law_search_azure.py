"""AI Search·임베딩 호출과 조문 적재 시험. send_request 를 바꿔 끼워 네트워크를 쓰지 않는다.

맨 아래 실제 서비스 시험은 SEARCH_LIVE=1 과 환경 변수가 모두 있을 때만 돈다 (CI 는 건너뜀).
이미 적재한 색인을 읽기만 하며, 여기서 직접 만든 가상 문장만 보낸다.
"""

import asyncio
import json
import logging
import os
from dataclasses import asdict

import pytest
from azure.core.exceptions import ServiceRequestError

from ai_core.contract import law_index, law_search_azure
from ai_core.contract.law_search import LawArticle, search_laws
from ai_core.contract.law_search_azure import (
    AzureEmbeddingClient,
    AzureLawIndex,
    LawServiceError,
    document_key,
)
from ai_core.contract.law_search_fake import FakeEmbedder
from ai_core.contract.masking import mask_pages

REQUEST_MARK = "요청표식-7f3a"
RESPONSE_MARK = "응답표식-9c1d"

ARTICLE = LawArticle(
    law_name="가상 임대차법",
    article_no="19의2",
    title="가상 제목",
    text="가상 본문",
    effective_date="2026-01-01",
    source_url="https://example.invalid/law",
    checked_on="2026-11-30",
)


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

    def json(self):
        if isinstance(self._body, str):
            return json.loads(self._body)
        return self._body


def fake_send(client, responses):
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
    return sent


def embedding_client(responses, **kwargs):
    kwargs.setdefault("retry_delays", (0, 0))
    client = AzureEmbeddingClient(
        "https://openai.invalid/", "test-embedding", FakeCredential(), **kwargs
    )
    return client, fake_send(client, responses)


def index_client(responses, **kwargs):
    kwargs.setdefault("retry_delays", (0, 0))
    client = AzureLawIndex("https://search.invalid/", "laws", FakeCredential(), **kwargs)
    return client, fake_send(client, responses)


def embeddings(*vectors):
    return FakeResponse(
        200, {"data": [{"index": i, "embedding": v} for i, v in enumerate(vectors)]}
    )


def uploaded(*statuses, code=200):
    return FakeResponse(code, {"value": [{"status": status} for status in statuses]})


def found(**changes):
    return {**asdict(ARTICLE), "@search.score": 0.5, **changes}


def test_embed_sends_request_and_orders_by_index():
    response = FakeResponse(
        200, {"data": [{"index": 1, "embedding": [2, 2]}, {"index": 0, "embedding": [1, 1]}]}
    )
    client, sent = embedding_client([response])
    assert run(client.embed(["가", "나"])) == [[1.0, 1.0], [2.0, 2.0]]
    assert sent[0].url == "https://openai.invalid/openai/v1/embeddings"
    assert json.loads(sent[0].content) == {
        "model": "test-embedding",
        "input": ["가", "나"],
        "encoding_format": "float",
    }


@pytest.mark.parametrize(
    "response",
    [
        embeddings([1.0]),  # 수가 모자람
        embeddings([1.0], [1.0, 2.0]),  # 크기가 다름
        embeddings([1.0], []),
        embeddings([1.0], ["x"]),
        embeddings([1.0], [float("nan")]),
        FakeResponse(200, {"data": [{"index": 0, "embedding": [1]}] * 2}),
        FakeResponse(200, "JSON 아님"),
    ],
)
def test_bad_embedding_responses(response):
    client, _ = embedding_client([response])
    with pytest.raises(LawServiceError) as caught:
        run(client.embed(["가", "나"]))
    assert caught.value.code == "bad_response"


def test_search_sends_hybrid_query_and_parses_hits():
    client, sent = index_client([FakeResponse(200, {"value": [found()]})])
    hits = run(client.search("가상 조항", [0.1, 0.2], 3))
    assert [(h.article, h.score) for h in hits] == [(ARTICLE, 0.5)]
    assert sent[0].url == "https://search.invalid/indexes/laws/docs/search?api-version=2024-07-01"
    body = json.loads(sent[0].content)
    assert body["search"] == "가상 조항"
    assert body["searchFields"] == "title,text"
    assert body["top"] == 3
    assert body["vectorQueries"] == [
        {"kind": "vector", "vector": [0.1, 0.2], "fields": "vector", "k": 3}
    ]
    assert set(body["select"].split(",")) == set(asdict(ARTICLE))


def test_search_without_results_is_empty():
    client, _ = index_client([FakeResponse(200, {"value": []})])
    assert run(client.search("가", [1.0], 5)) == []


@pytest.mark.parametrize(
    "body",
    [
        {"value": [found(text=None)]},
        {"value": [found(**{"@search.score": "1"})]},
        {"value": [{"law_name": "가"}]},
        {"value": "x"},
        {},
    ],
)
def test_bad_search_responses(body):
    client, _ = index_client([FakeResponse(200, body)])
    with pytest.raises(LawServiceError) as caught:
        run(client.search("가", [1.0], 5))
    assert caught.value.code == "bad_response"


@pytest.mark.parametrize("status", law_search_azure.RETRY_STATUSES)
def test_retries_then_succeeds(status):
    client, sent = index_client([FakeResponse(status), FakeResponse(200, {"value": []})])
    assert run(client.search("가", [1.0], 5)) == []
    assert len(sent) == 2


@pytest.mark.parametrize(
    ("failure", "code"),
    [
        (FakeResponse(429), "http_429"),
        (ServiceRequestError("x"), "unavailable"),
        ("hang", "unavailable"),
    ],
)
def test_gives_up_after_retries(failure, code):
    client, sent = index_client([failure] * 3, timeout=0.01)
    with pytest.raises(LawServiceError) as caught:
        run(client.search("가", [1.0], 5))
    assert caught.value.code == code
    assert len(sent) == 3


@pytest.mark.parametrize("status", [400, 401, 403, 404])
def test_other_errors_are_not_retried(status):
    client, sent = index_client([FakeResponse(status)])
    with pytest.raises(LawServiceError) as caught:
        run(client.search("가", [1.0], 5))
    assert caught.value.code == f"http_{status}"
    assert len(sent) == 1


@pytest.mark.parametrize(
    "responses",
    [
        [FakeResponse(400, {"error": f"{REQUEST_MARK} {RESPONSE_MARK}"})],
        [FakeResponse(503, {"error": RESPONSE_MARK})] * 3,
        [FakeResponse(200, RESPONSE_MARK)],
        [ServiceRequestError(f"{REQUEST_MARK} {RESPONSE_MARK}")] * 3,
    ],
)
def test_errors_and_logs_have_no_bodies(caplog, responses):
    caplog.set_level(logging.DEBUG)
    client, _ = index_client(list(responses))
    with pytest.raises(LawServiceError) as caught:
        run(client.search(REQUEST_MARK, [1.0], 5))
    shown = f"{caught.value!r} {caplog.text}"
    assert REQUEST_MARK not in shown
    assert RESPONSE_MARK not in shown
    assert caught.value.__suppress_context__ or caught.value.__context__ is None


def test_create_index_defines_metadata_and_vector_fields():
    client, sent = index_client([FakeResponse(201)])
    run(client.create_or_update(8))
    assert sent[0].method == "PUT"
    assert sent[0].url == "https://search.invalid/indexes/laws?api-version=2024-07-01"
    assert sent[0].headers["Prefer"] == "return=representation"
    body = json.loads(sent[0].content)
    columns = {column["name"]: column for column in body["fields"]}
    assert set(columns) == {"id", "vector", *asdict(ARTICLE)}
    assert columns["id"]["key"] is True
    assert columns["text"]["analyzer"] == "ko.lucene"
    assert columns["vector"]["dimensions"] == 8
    profile = body["vectorSearch"]["profiles"][0]
    assert columns["vector"]["vectorSearchProfile"] == profile["name"]
    assert profile["algorithm"] == body["vectorSearch"]["algorithms"][0]["name"]


def test_document_key_is_safe_and_stable_per_article():
    key = document_key(ARTICLE)
    assert key.isalnum() and key.isascii()
    assert key == document_key(LawArticle(**{**asdict(ARTICLE), "text": "개정한 본문"}))
    assert key != document_key(LawArticle(**{**asdict(ARTICLE), "article_no": "19"}))


def test_upload_is_batched(monkeypatch):
    monkeypatch.setattr(law_search_azure, "UPLOAD_BATCH", 2)
    client, sent = index_client([uploaded(True, True), uploaded(True)])
    run(client.upload([ARTICLE] * 3, [[1.0]] * 3))
    assert [len(json.loads(request.content)["value"]) for request in sent] == [2, 1]
    document = json.loads(sent[0].content)["value"][0]
    assert document == {
        "@search.action": "mergeOrUpload",
        "id": document_key(ARTICLE),
        **asdict(ARTICLE),
        "vector": [1.0],
    }


@pytest.mark.parametrize("response", [uploaded(True, False, code=207), uploaded(True)])
def test_partly_failed_upload_is_an_error(response):
    client, _ = index_client([response])
    with pytest.raises(LawServiceError) as caught:
        run(client.upload([ARTICLE] * 2, [[1.0]] * 2))
    assert caught.value.code == "upload_failed"


ARTICLE_KEY = document_key(ARTICLE)
OLD_KEY = document_key(LawArticle(**{**asdict(ARTICLE), "article_no": "640"}))


def keys(*values, code=200):
    return FakeResponse(code, {"value": [{"id": value} for value in values]})


def test_keys_are_read_page_by_page_in_key_order(monkeypatch):
    monkeypatch.setattr(law_search_azure, "KEY_PAGE", 2)
    client, sent = index_client([keys("a", "b"), keys("c")])
    assert run(client.keys()) == {"a", "b", "c"}
    bodies = [json.loads(request.content) for request in sent]
    assert [(b["skip"], b["top"], b["orderby"], b["select"]) for b in bodies] == [
        (0, 2, "id", "id"),
        (2, 2, "id", "id"),
    ]


def test_empty_index_has_no_keys():
    client, sent = index_client([keys()])
    assert run(client.keys()) == set()
    assert len(sent) == 1


@pytest.mark.parametrize("body", [{"value": [{"id": ""}]}, {"value": [{}]}, {"value": ["a"]}, {}])
def test_bad_key_responses(body):
    client, _ = index_client([FakeResponse(200, body)])
    with pytest.raises(LawServiceError) as caught:
        run(client.keys())
    assert caught.value.code == "bad_response"


def test_delete_is_batched_and_sends_keys_only(monkeypatch):
    monkeypatch.setattr(law_search_azure, "UPLOAD_BATCH", 2)
    client, sent = index_client([uploaded(True, True), uploaded(True)])
    run(client.delete(["a", "b", "c"]))
    assert [json.loads(request.content)["value"] for request in sent] == [
        [{"@search.action": "delete", "id": "a"}, {"@search.action": "delete", "id": "b"}],
        [{"@search.action": "delete", "id": "c"}],
    ]


@pytest.mark.parametrize("response", [uploaded(True, False, code=207), uploaded(True)])
def test_partly_failed_delete_is_an_error(response):
    client, _ = index_client([response])
    with pytest.raises(LawServiceError) as caught:
        run(client.delete(["a", "b"]))
    assert caught.value.code == "delete_failed"


def test_index_articles_removes_articles_left_out_of_file():
    responses = [FakeResponse(204), uploaded(True), keys(ARTICLE_KEY, OLD_KEY), uploaded(True)]
    client, sent = index_client(responses)
    assert run(law_index.index_articles([ARTICLE], FakeEmbedder(), client)) == (1, 1)
    assert json.loads(sent[-1].content)["value"] == [{"@search.action": "delete", "id": OLD_KEY}]


def test_failed_upload_removes_nothing():
    client, sent = index_client([FakeResponse(204), uploaded(False)])
    with pytest.raises(LawServiceError):
        run(law_index.index_articles([ARTICLE], FakeEmbedder(), client))
    assert len(sent) == 2  # 색인 준비와 적재만. 키 조회와 삭제는 없다


def test_new_article_not_yet_visible_is_not_removed():
    """적재 직후 키 조회에 새 문서가 안 보여도 입력에 있는 조문은 지우지 않는다."""
    client, sent = index_client([FakeResponse(204), uploaded(True), keys()])
    assert run(law_index.index_articles([ARTICLE], FakeEmbedder(), client)) == (1, 0)
    assert len(sent) == 3


def test_main_reports_removed_documents(tmp_path, monkeypatch, capsys):
    for name in law_index._ENVS:
        monkeypatch.setenv(name, "https://example.invalid")

    async def fake_run(articles, settings):
        return len(articles), 2

    monkeypatch.setattr(law_index, "_run", fake_run)
    assert law_index.main([str(write(tmp_path, asdict(ARTICLE)))]) == 0
    assert "조문 1개, 목록에 없어 지운 문서 2개" in capsys.readouterr().out


def write(tmp_path, *items):
    path = tmp_path / "laws.jsonl"
    lines = [
        item if isinstance(item, str) else json.dumps(item, ensure_ascii=False) for item in items
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_load_articles_ignores_extra_fields_and_blank_lines(tmp_path):
    path = write(tmp_path, {**asdict(ARTICLE), "extra": 1}, "")
    assert law_index.load_articles(path) == [ARTICLE]


@pytest.mark.parametrize(
    "changes",
    [
        {"law_name": ""},
        {"text": None},
        {"article_no": 19},
        {"article_no": "19조의2"},
        {"article_no": "제19"},
        {"effective_date": "2026-02-30"},
        {"effective_date": "20260101"},
        {"checked_on": "어제"},
        {"source_url": "법제처"},
    ],
)
def test_one_invalid_article_rejects_the_file(tmp_path, changes):
    valid = {**asdict(ARTICLE), "article_no": "1"}
    path = write(tmp_path, valid, {**asdict(ARTICLE), **changes})
    with pytest.raises(law_index.ArticleFileError, match="2번째 줄"):
        law_index.load_articles(path)


@pytest.mark.parametrize("lines", [[""], ["JSON 아님"], ["[]"], [asdict(ARTICLE)] * 2])
def test_empty_broken_or_duplicate_file_is_rejected(tmp_path, lines):
    with pytest.raises(law_index.ArticleFileError):
        law_index.load_articles(write(tmp_path, *lines))


def test_index_articles_uses_vector_size_from_embedder():
    client, sent = index_client([FakeResponse(204), uploaded(True), keys(ARTICLE_KEY)])
    embedder = FakeEmbedder()
    assert run(law_index.index_articles([ARTICLE], embedder, client)) == (1, 0)
    assert embedder.batches == [["가상 임대차법 제19조의2 가상 제목\n가상 본문"]]
    assert json.loads(sent[0].content)["fields"][-1]["dimensions"] == 2
    assert sent[1].url.startswith("https://search.invalid/indexes/laws/docs/index?")


def test_embedding_failure_leaves_index_untouched():
    client, sent = index_client([])
    with pytest.raises(RuntimeError):
        run(law_index.index_articles([ARTICLE], FakeEmbedder(error=RuntimeError()), client))
    assert sent == []


def test_check_option_calls_nothing(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(law_index, "_run", lambda *args: pytest.fail("호출하면 안 된다"))
    assert law_index.main([str(write(tmp_path, asdict(ARTICLE))), "--check"]) == 0
    assert "법령 1개, 조문 1개" in capsys.readouterr().out


def test_missing_settings_stop_before_calls(tmp_path, monkeypatch, capsys):
    for name in law_index._ENVS:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(law_index, "_run", lambda *args: pytest.fail("호출하면 안 된다"))
    assert law_index.main([str(write(tmp_path, asdict(ARTICLE)))]) == 1
    assert "AZURE_SEARCH_ENDPOINT" in capsys.readouterr().err


def test_invalid_file_exits_with_error(tmp_path, capsys):
    assert law_index.main([str(tmp_path / "없음.jsonl")]) == 1
    assert "조문 파일 오류" in capsys.readouterr().err


# ---------- 실제 서비스 (직접 만든 가상 문장만 보낸다. 평가 데이터는 쓰지 않는다) ----------

needs_live = pytest.mark.skipif(
    not (os.environ.get("SEARCH_LIVE") == "1" and all(map(os.environ.get, law_index._ENVS))),
    reason="SEARCH_LIVE=1 과 AI Search·임베딩 환경 변수가 없음 (실제 호출)",
)

LIVE_PAGES = [
    [
        "1. 임차인이 새 임차인에게서 권리금을 받는 것을 임대인은 막지 않는다.",
        "2. 건물의 지붕이 새면 임대인이 고친다.",
    ]
]


@needs_live
def test_live_search_example_clauses():
    """실제 색인의 예시 조항 검색 결과를 출력한다. `-s` 로 실행해 사람이 확인한다.

    통과는 조항마다 결과가 왔다는 뜻이며, 맞는 조문이 나왔다는 뜻이 아니다.
    """
    from azure.identity.aio import DefaultAzureCredential

    async def scenario():
        async with DefaultAzureCredential() as credential:
            async with (
                AzureEmbeddingClient(
                    os.environ[law_index.OPENAI_ENDPOINT_ENV],
                    os.environ[law_search_azure.EMBEDDING_DEPLOYMENT_ENV],
                    credential,
                ) as embedder,
                AzureLawIndex(
                    os.environ[law_search_azure.SEARCH_ENDPOINT_ENV],
                    os.environ[law_search_azure.SEARCH_INDEX_ENV],
                    credential,
                ) as index,
            ):
                return await search_laws(mask_pages(LIVE_PAGES), embedder, index)

    results = run(scenario())
    for result in results:
        print(result.clause.positions)
        for hit in result.hits:
            print(
                f"  {hit.article.law_name} {hit.article.article_no} {hit.article.title} {hit.score}"
            )
    assert len(results) == 2
    assert all(result.hits for result in results)
