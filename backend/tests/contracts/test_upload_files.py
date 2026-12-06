"""A15 업로드 검사: 파일 형식·크기·쪽수(DB 없음)와 DB 전에 끝나는 동의·설정 검사."""

import asyncio
import io

import pytest
from pypdf import PdfWriter

from app.config import settings
from app.contracts import service
from app.contracts.calculations import (
    JPEG,
    MAX_FILE_BYTES,
    PDF,
    PNG,
    FileProblem,
    InspectedFile,
    inspect_files,
    media_type_of,
)
from app.errors import AppError

JPG_BYTES = b"\xff\xd8\xff\xe0" + b"0" * 100
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"0" * 100


def pdf(pages: int = 1, password: str | None = None) -> bytes:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=595, height=842)
    if password is not None:
        writer.encrypt(password)
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def problem(files) -> str:
    with pytest.raises(FileProblem) as raised:
        inspect_files(files)
    return raised.value.code


# 형식


@pytest.mark.parametrize(
    ("data", "kind"),
    [(JPG_BYTES, JPEG), (PNG_BYTES, PNG), (pdf(), PDF), (b"GIF89a", None), (b"", None)],
)
def test_type_comes_from_content(data, kind):
    assert media_type_of(data) == kind


@pytest.mark.parametrize(
    "data",
    [
        b"GIF89a....",
        b"PK\x03\x04 docx",
        # 확장자만 PDF로 바꾼 글
        "계약서 본문".encode(),
        # PDF 머리만 있고 깨진 파일
        b"%PDF-1.7 broken",
    ],
)
def test_unsupported_or_broken_file_is_415(data):
    assert problem([data]) == "unsupported_file"


def test_no_files_is_unsupported():
    assert problem([]) == "unsupported_file"


# 크기


def test_file_at_size_limit_is_accepted():
    assert inspect_files([PNG_BYTES + b"0" * (MAX_FILE_BYTES - len(PNG_BYTES))]) == [
        InspectedFile(PNG, 1)
    ]


def test_file_over_size_limit_is_413():
    assert problem([PNG_BYTES + b"0" * MAX_FILE_BYTES]) == "file_too_large"


def test_total_over_20mb_is_413():
    file = PNG_BYTES + b"0" * (MAX_FILE_BYTES - len(PNG_BYTES))
    # 10MB 두 개는 되고, 1바이트라도 더하면 넘는다.
    assert len(inspect_files([file, file])) == 2
    assert problem([file, file, PNG_BYTES]) == "file_too_large"


def test_size_is_checked_before_type():
    assert problem([b"GIF89a" + b"0" * MAX_FILE_BYTES]) == "file_too_large"


# 쪽수


def test_image_is_one_page_and_pdf_counts_its_pages():
    result = inspect_files([JPG_BYTES, pdf(3), PNG_BYTES])

    assert result == [InspectedFile(JPEG, 1), InspectedFile(PDF, 3), InspectedFile(PNG, 1)]


def test_ten_pages_is_accepted_and_eleven_is_422():
    assert sum(item.pages for item in inspect_files([pdf(9), JPG_BYTES])) == 10
    assert problem([pdf(10), JPG_BYTES]) == "too_many_pages"
    assert problem([pdf(11)]) == "too_many_pages"


@pytest.mark.parametrize("password", ["", "secret"])
def test_encrypted_pdf_is_422(password):
    assert problem([pdf(1, password=password)]) == "encrypted_file"


def test_file_count_over_ten_is_too_many_pages():
    service.check_file_count(10)
    with pytest.raises(AppError) as raised:
        service.check_file_count(11)
    assert (raised.value.status, raised.value.code) == (422, "too_many_pages")


# 동의·설정 (DB를 열기 전에 끝난다)


def create(files, consent_version="contract-draft-2026-12-06", consented=True):
    # db·store·analyzer가 None이므로 DB에 닿기 전에 끝나는 검사만 확인한다.
    return asyncio.run(
        service.create_contract(
            None,
            None,
            None,
            None,
            files,
            consent_version=consent_version,
            consented=consented,
            diagnosis_id=None,
        )
    )


def error_of(call) -> tuple[int, str]:
    with pytest.raises(AppError) as raised:
        call()
    return raised.value.status, raised.value.code


@pytest.mark.parametrize(
    ("consent_version", "consented"),
    [
        ("contract-draft-2026-12-06", False),
        # 바뀐 안내(법령 검색 전송, 처리 위치)를 보지 않은 이전 버전의 동의는 받지 않는다.
        ("contract-draft-2026-11", True),
        ("contract-draft-2026-12", True),
        ("old-version", True),
        (None, True),
    ],
)
def test_missing_or_unknown_consent_is_422(consent_version, consented):
    assert error_of(lambda: create([pdf()], consent_version, consented)) == (
        422,
        "consent_required",
    )


@pytest.mark.parametrize(
    "consent_version", ["contract-draft-2026-12-04", "contract-draft-2026-12-06"]
)
def test_previous_and_current_consent_versions_pass_the_check(consent_version):
    # 배포 중 옛 화면이 보내는 직전 버전도 받는다. 마지막 값이 현재 버전이다.
    service.check_consent(consent_version, True)
    assert settings.contract_consent_versions[-1] == "contract-draft-2026-12-06"


@pytest.mark.parametrize(
    ("files", "expected"),
    [
        ([b"GIF89a"], (415, "unsupported_file")),
        ([PNG_BYTES + b"0" * MAX_FILE_BYTES], (413, "file_too_large")),
        ([pdf(11)], (422, "too_many_pages")),
        ([pdf(1, password="secret")], (422, "encrypted_file")),
    ],
)
def test_file_problems_map_to_api_errors(files, expected):
    assert error_of(lambda: create(files)) == expected


def test_consent_is_checked_before_files():
    assert error_of(lambda: create([b"GIF89a"], consented=False))[1] == "consent_required"


def test_without_analysis_services_upload_is_503():
    # 분석 서비스 주소가 없으면 실행기(analyzer)가 None이다.
    assert error_of(lambda: create([pdf()])) == (503, "service_unavailable")
