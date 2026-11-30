"""Blob 내려받기: 경로 변환과 내려받기 (가짜 컨테이너, 가짜 값)."""

import asyncio
import types
from pathlib import Path

import pytest

from app.jobs.download_raw import download, local_path

PREFIX = "stats/"


class Stream:
    def __init__(self, data: bytes) -> None:
        self.data = data

    async def readall(self) -> bytes:
        return self.data


class Container:
    def __init__(self, blobs: dict[str, bytes]) -> None:
        self.blobs = blobs

    async def list_blobs(self, name_starts_with: str):
        for name in self.blobs:
            if name.startswith(name_starts_with):
                yield types.SimpleNamespace(name=name)

    async def download_blob(self, name: str) -> Stream:
        return Stream(self.blobs[name])


def test_local_path_는_prefix를_떼고_dest_안에_둔다(tmp_path: Path):
    assert local_path(tmp_path, PREFIX, "stats/01_OA/a.zip") == tmp_path / "01_OA" / "a.zip"


@pytest.mark.parametrize("name", ["stats/", "stats/dir/", "stats/../x.zip", "stats/a/../../x.zip"])
def test_local_path_는_폴더_표시와_상위_경로를_건너뛴다(tmp_path: Path, name: str):
    assert local_path(tmp_path, PREFIX, name) is None


def test_download_는_prefix_아래_파일만_내려받는다(tmp_path: Path):
    container = Container(
        {
            "stats/01_OA/a.zip": b"A",
            "stats/03_OA/c.csv": b"C",
            "stats/../evil.zip": b"X",
            "other/b.zip": b"B",
        }
    )

    count = asyncio.run(download(container, PREFIX, tmp_path))

    assert count == 2
    assert (tmp_path / "01_OA" / "a.zip").read_bytes() == b"A"
    assert (tmp_path / "03_OA" / "c.csv").read_bytes() == b"C"
    assert not (tmp_path.parent / "evil.zip").exists()


def test_download_는_파일이_없으면_0(tmp_path: Path):
    assert asyncio.run(download(Container({}), PREFIX, tmp_path)) == 0
