"""계약서 업로드 파일 검사(A15). DB·네트워크 없이 파일 바이트만 본다.

확장자나 브라우저가 보낸 형식이 아니라 실제 내용으로 형식을 정한다. 이미지 1장은 1쪽,
PDF는 문서의 쪽수로 센다. 오류에는 파일 내용과 파일명을 넣지 않는다.
"""

import io
import logging
from collections.abc import Sequence
from dataclasses import dataclass

from pypdf import PdfReader

# 프론트 `lib/contract-upload.ts`와 같은 값
MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_TOTAL_BYTES = 20 * 1024 * 1024
MAX_PAGES = 10

JPEG, PNG, PDF = "image/jpeg", "image/png", "application/pdf"
_SIGNATURES = ((b"\xff\xd8\xff", JPEG), (b"\x89PNG\r\n\x1a\n", PNG), (b"%PDF-", PDF))

# pypdf는 깨진 PDF를 읽으며 경고를 남긴다. 계약서 내용이 섞이지 않게 오류만 남긴다.
logging.getLogger("pypdf").setLevel(logging.ERROR)


class FileProblem(Exception):
    """API 명세서 A15의 오류 코드 하나. 메시지에 파일 내용을 넣지 않는다."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class InspectedFile:
    media_type: str
    pages: int


def media_type_of(data: bytes) -> str | None:
    """파일 앞부분으로 형식을 정한다. JPG·PNG·PDF가 아니면 None."""
    return next((kind for magic, kind in _SIGNATURES if data.startswith(magic)), None)


def _pdf_pages(data: bytes) -> int:
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise FileProblem("encrypted_file")
        pages = len(reader.pages)
    except FileProblem:
        raise
    except Exception:
        # 깨진 PDF는 읽을 수 없는 형식으로 본다. 원래 예외에는 문서 조각이 섞일 수 있다.
        raise FileProblem("unsupported_file") from None
    if pages < 1:
        raise FileProblem("unsupported_file")
    return pages


def inspect_files(files: Sequence[bytes]) -> list[InspectedFile]:
    """크기 → 형식 → 암호화 → 쪽수 순서로 검사한다. 하나라도 어긋나면 FileProblem.

    CPU를 쓰는 PDF 해석이 들어 있어 백엔드는 `asyncio.to_thread`로 부른다.
    """
    if not files:
        raise FileProblem("unsupported_file")
    if any(len(data) > MAX_FILE_BYTES for data in files):
        raise FileProblem("file_too_large")
    if sum(len(data) for data in files) > MAX_TOTAL_BYTES:
        raise FileProblem("file_too_large")

    kinds = [media_type_of(data) for data in files]
    if None in kinds:
        raise FileProblem("unsupported_file")
    inspected = []
    for data, kind in zip(files, kinds, strict=True):
        pages = _pdf_pages(data) if kind == PDF else 1
        inspected.append(InspectedFile(kind, pages))
        if sum(item.pages for item in inspected) > MAX_PAGES:
            raise FileProblem("too_many_pages")
    return inspected
