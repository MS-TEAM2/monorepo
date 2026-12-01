"""테스트용 가짜 임베딩·검색 클라이언트. 운영에서 쓰지 않는다.

글을 밖으로 보내지 않고 실제로 검색하지도 않는다. 정해 둔 결과를 돌려주거나 정해 둔 실패를 낸다.
이 클래스로 통과한 테스트는 실제 서비스의 검색 품질과 연결을 확인한 것이 아니다.
"""

from collections.abc import Mapping, Sequence

from ai_core.contract.law_search import LawHit


class FakeEmbedder:
    def __init__(self, *, error: Exception | None = None):
        self.error = error
        self.batches: list[list[str]] = []  # 받은 글. 시험에서 무엇이 나가는지 확인한다

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        self.batches.append(list(texts))
        if self.error is not None:
            raise self.error
        return [[float(len(text)), 1.0] for text in texts]


class FakeLawSearcher:
    def __init__(
        self,
        hits: Mapping[str, Sequence[LawHit]] | None = None,
        *,
        error: Exception | None = None,
        fail_after: int = 0,  # error 가 있을 때, 앞의 이 횟수는 성공한다
    ):
        self.hits = dict(hits or {})  # 검색어에 이 글이 있으면 그 결과를 돌려준다
        self.error = error
        self.fail_after = fail_after
        self.queries: list[tuple[str, list[float], int]] = []

    async def search(self, text: str, vector: Sequence[float], top: int) -> list[LawHit]:
        self.queries.append((text, list(vector), top))
        if self.error is not None and len(self.queries) > self.fail_after:
            raise self.error
        for keyword, hits in self.hits.items():
            if keyword in text:
                return list(hits)
        return []
