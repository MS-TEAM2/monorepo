"""Blob 폴더를 로컬 폴더로 내려받는다. 수집 예약 실행(SCRUM-169)의 첫 단계다.

    python -m app.jobs.download_raw --account-url https://<계정>.blob.core.windows.net \\
        --container raw --prefix 서울시_상권분석서비스/ --dest /tmp/stats

상권분석서비스 원천 파일은 사람이 분기마다 올린다. 접속은 관리 ID로 하고 키를 쓰지 않는다.
`ai_core`는 Azure SDK를 쓰지 않으므로 내려받기는 여기서 하고, 수집은 `--stats-dir`로 읽는다.
"""

import argparse
import asyncio
import sys
from pathlib import Path, PurePosixPath

CONNECTION_TIMEOUT_SECONDS = 5
READ_TIMEOUT_SECONDS = 120


def local_path(dest: Path, prefix: str, blob_name: str) -> Path | None:
    """블롭 이름을 `dest` 안의 경로로 바꾼다. 폴더 표시이거나 `dest` 밖으로 나가면 None."""
    relative = PurePosixPath(blob_name.removeprefix(prefix))
    if blob_name.endswith("/") or not relative.name or ".." in relative.parts:
        return None
    return dest.joinpath(*relative.parts)


async def download(container, prefix: str, dest: Path) -> int:
    """`prefix` 아래 블롭을 모두 `dest`로 내려받고 개수를 돌려준다. 하나도 없으면 0."""
    count = 0
    async for blob in container.list_blobs(name_starts_with=prefix):
        target = local_path(dest, prefix, blob.name)
        if target is None:
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        stream = await container.download_blob(blob.name)
        target.write_bytes(await stream.readall())
        count += 1
    return count


async def run(account_url: str, container_name: str, prefix: str, dest: Path) -> int:
    from azure.identity.aio import DefaultAzureCredential
    from azure.storage.blob.aio import ContainerClient

    async with DefaultAzureCredential() as credential:
        async with ContainerClient(
            account_url,
            container_name,
            credential=credential,
            connection_timeout=CONNECTION_TIMEOUT_SECONDS,
            read_timeout=READ_TIMEOUT_SECONDS,
        ) as container:
            return await download(container, prefix, dest)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.jobs.download_raw")
    parser.add_argument("--account-url", required=True)
    parser.add_argument("--container", default="raw")
    parser.add_argument("--prefix", default="")
    parser.add_argument("--dest", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        count = asyncio.run(run(args.account_url, args.container, args.prefix, args.dest))
    except Exception as e:  # 접속 정보가 섞일 수 있어 종류만 출력한다.
        sys.stdout.write(f"download_failed {type(e).__name__}\n")
        return 1
    sys.stdout.write(f"downloaded {count}\n")
    # 파일이 없으면 수집이 "원천 파일 없음"으로 실패를 남기므로 여기서는 성공으로 본다.
    return 0


if __name__ == "__main__":
    sys.exit(main())
