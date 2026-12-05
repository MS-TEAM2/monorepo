from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictFloat,
    StrictInt,
    field_validator,
)
from pydantic.functional_validators import SkipValidation

# canceling 계약은 404라 응답에 없다.
ContractStatus = Literal["processing", "needs_review", "confirmed", "failed"]
ContractStep = Literal["ocr", "masking", "analysis", "deletion"]
ContractErrorCode = Literal[
    "unreadable",
    "not_contract",
    "masking_failed",
    "analysis_failed",
    "service_unavailable",
    "timeout",
]
TermKey = Literal[
    "deposit",
    "monthly_rent",
    "management_fee",
    "rent_vat_included",
    "start_date",
    "end_date",
    "annual_increase_rate",
    "early_termination",
    "restoration",
]
RuleId = Literal["R01", "R02", "R03", "R04", "R05", "R06", "R07", "R08"]
Severity = Literal["high", "medium", "low"]
LawCheckStatus = Literal["ok", "failed"]
# upload: 계약서 파일을 올려 분석한 계약(A15), manual: 조건을 직접 입력한 계약(A41)
ContractSource = Literal["upload", "manual"]


class EarlyTerminationValue(BaseModel):
    """`early_termination`의 값. 모르는 항목은 null이다."""

    allowed: bool | None
    penalty_amount: int | None = Field(description="원")
    notice_months: int | None = Field(ge=0, le=120)
    penalty_covers_remaining_rent: bool | None


class RestorationValue(BaseModel):
    """`restoration`의 값. 모르는 항목은 null이다."""

    scope: str | None = Field(max_length=500)
    estimated_cost: int | None = Field(description="원")


# 조건 키별 형식(테이블 정의서의 조건 키 표). Strict 형식은 true와 1이 섞이지 않게 한다.
TermValue = StrictBool | StrictInt | StrictFloat | date | EarlyTerminationValue | RestorationValue

TERM_VALUE_DESCRIPTION = (
    "조건 키별 형식: `deposit`·`monthly_rent`·`management_fee`는 원 단위 정수, "
    "`rent_vat_included`는 boolean, `start_date`·`end_date`는 날짜, "
    "`annual_increase_rate`는 0–1, `early_termination`과 `restoration`은 객체"
)


class ContractUploadForm(BaseModel):
    """A15 multipart의 파일 외 필드. 명세의 요청 형식은 router의 UPLOAD_BODY에 있다."""

    consent_version: str = Field(max_length=100)
    consented: bool
    diagnosis_id: UUID | None = None


class ContractAcceptedResponse(BaseModel):
    id: UUID = Field(examples=["00000000-0000-4000-8000-000000000004"])
    status: Literal["processing"]
    step: ContractStep = Field(examples=["ocr"])


class ContractTerm(BaseModel):
    term_key: TermKey
    extracted_value: TermValue | None = Field(
        description=f"신뢰도가 낮으면 null. {TERM_VALUE_DESCRIPTION}"
    )
    confirmed_value: TermValue | None = Field(
        description=f"사용자가 확인하기 전에는 null. {TERM_VALUE_DESCRIPTION}"
    )
    evidence_text: str | None = Field(description="마스킹한 근거 문장")
    page_no: int | None
    confidence: float | None = Field(ge=0, le=1)


class ContractLaw(BaseModel):
    law_name: str
    article_no: str
    source_url: str
    effective_on: date
    checked_at: datetime


class ContractFinding(BaseModel):
    id: UUID
    rule_id: RuleId
    severity: Severity
    evidence_text: str = Field(description="마스킹한 원문")
    page_no: int | None
    reason: str
    check_points: list[str]
    suggestion: str | None = Field(description="법률 확인 전에는 null")
    question: str = Field(description="중개사에게 물을 질문")
    law: ContractLaw | None = Field(description="원문을 대조하지 않았으면 null")
    confidence: float = Field(ge=0, le=1)


class ContractLawCitation(BaseModel):
    """추가 확인 항목의 근거 조문. 분석할 때 검색한 조문의 값이다."""

    law_name: str
    article_no: str = Field(description="'10' 또는 '19의2' 형식")
    title: str
    effective_on: date
    source_url: str


class ContractAdditionalCheck(BaseModel):
    """R01–R08 밖의 `추가 확인 항목`. rule_id와 중요도가 없다."""

    id: UUID
    page_no: int
    evidence_text: str = Field(description="마스킹한 원문")
    reason: str
    check_points: list[str]
    question: str = Field(description="중개사에게 물을 질문")
    laws: list[ContractLawCitation] = Field(
        min_length=1,
        description="검색 결과에 있던 조문. 그 조항에 적용된다는 뜻은 아니다",
    )


class ContractLawCheck(BaseModel):
    """R01–R08 밖 조항의 법령 확인 결과. failed는 확인하지 못했다는 뜻이라 '항목 없음'과 다르다."""

    status: LawCheckStatus
    items: list[ContractAdditionalCheck] = Field(description="failed면 빈 배열")


JudgmentVerdict = Literal["ok", "check", "caution"]


class ContractJudgmentLaw(BaseModel):
    """판정의 근거 조문. 분석할 때 검색한 조문의 값이다. 규칙 주제의 조문만 담는다."""

    law_name: str
    article_no: str = Field(description="'10' 또는 '19의2' 형식")
    title: str
    effective_on: date
    source_url: str
    plain: str | None = Field(description="팀이 미리 쓴 쉬운 설명. 없으면 null")


class ContractJudgment(BaseModel):
    """특약 한 줄의 판정. ok의 reason·question은 빈 문자열이고 check_points·laws는 빈 배열이다."""

    id: UUID
    page_no: int
    evidence_text: str = Field(description="마스킹한 원문")
    verdict: JudgmentVerdict = Field(
        description="ok(괜찮음)는 위험 신호를 찾지 못했다는 뜻이며 문제가 없다는 보증이 아니다"
    )
    phrase: str | None = Field(
        description="줄에서 문제가 되는 구절. 줄에 그대로 있는 글이며 알 수 없으면 null"
    )
    rule_id: str | None = Field(description="R01–R08이 찾은 줄만 값이 있고 나머지는 null")
    severity: Literal["high", "medium", "low"] | None = Field(description="rule_id가 있을 때만")
    reason: str = Field(description="규칙별·유형별 고정 문구")
    check_points: list[str]
    question: str = Field(description="중개사에게 물을 질문")
    laws: list[ContractJudgmentLaw] = Field(
        max_length=3,
        description="규칙 주제의 조문. 검색 결과에 있던 조문이며 그 줄에 적용된다는 뜻은 아니다",
    )
    source: Literal["ocr", "user"] = Field(
        default="ocr",
        description=(
            "ocr은 올린 계약서에서 읽어 판정한 특약, user는 사용자가 직접 추가한 특약(A47)이다. "
            "user는 자동 분석을 하지 않아 verdict가 check이고 reason·check_points·question은 "
            "고정 문구이며 page_no가 0이면 쪽을 적지 않은 것이다"
        ),
    )


class ContractJudgments(BaseModel):
    """특약별 판정. failed는 법령 근거를 붙이지 못했다는 뜻이고 items에 R01–R08 판정은 있다."""

    status: LawCheckStatus
    items: list[ContractJudgment]


# 아래 네 모델은 계약 반영(A18) 응답 형식이다. A16의 application이 같은 형식을 쓴다.
class ContractProfitSnapshot(BaseModel):
    monthly_rent: int = Field(description="부가세를 뺀 공급가")
    break_even_sales: int
    monthly_profit: int | None
    estimated_loss: int | None


class ContractTermChange(BaseModel):
    """확인한 조건 중 진단 입력과 다른 것. 값은 입력·확인한 원래 값이다."""

    term_key: TermKey
    before: TermValue | None = Field(description="진단에 없던 조건은 null")
    after: TermValue
    affects_profit: bool


class ContractExit(BaseModel):
    month: int = Field(ge=1, le=120)
    obligation_months: int = Field(ge=0, le=120)
    restoration_cost: int | None
    penalty_amount: int | None
    penalty_covers_remaining_rent: bool | None


class ContractApplication(BaseModel):
    before: ContractProfitSnapshot
    after: ContractProfitSnapshot
    term_changes: list[ContractTermChange]
    assumptions: list[str]
    simulation_id: UUID
    exit: ContractExit
    created_at: datetime


class ContractDetailResponse(BaseModel):
    """처리 중과 실패에는 terms, findings가 빈 배열이다. 처리가 끝나면 terms는 9개다."""

    id: UUID = Field(examples=["00000000-0000-4000-8000-000000000004"])
    diagnosis_id: UUID | None = Field(
        description="연결 전이거나 진단 만료·삭제로 연결이 풀리면 null",
        examples=["00000000-0000-4000-8000-000000000001"],
    )
    status: ContractStatus
    source: ContractSource = Field(
        description="upload는 계약서를 올려 분석한 계약, "
        "manual은 조건을 직접 입력한 계약(A41)이다. manual은 특약을 분석하지 않아 "
        "`findings`가 항상 빈 배열이고 `law_check`·`judgments`는 null이다. "
        "빈 `findings`를 '위험 특약 없음'으로 보여 주지 않도록 이 값으로 구분한다"
    )
    step: ContractStep | None = Field(description="processing일 때만 값이 있다")
    original_deleted: bool = Field(description="직접 작성 계약은 원본이 없어 항상 true다")
    terms: list[ContractTerm]
    findings: list[ContractFinding]
    law_check: ContractLawCheck | None = Field(
        description="법령 확인을 실행하지 않았거나 분석 전·실패면 null"
    )
    judgments: ContractJudgments | None = Field(
        description="특약별 판정. 실행하지 않았거나 분석 전·실패면 null"
    )
    application: ContractApplication | None = Field(description="가장 최근 계약 반영 결과")
    error_code: ContractErrorCode | None
    created_at: datetime
    expires_at: datetime = Field(description="계약 생성 후 30일. 진단 만료와 따로 계산한다")
    notice: str = Field(examples=["법률 자문이 아닌 검토 보조입니다"])


class ContractListDiagnosis(BaseModel):
    """A32 항목에 담는 연결한 진단."""

    id: UUID = Field(examples=["00000000-0000-4000-8000-000000000001"])
    address: str = Field(examples=["예시 주소"])
    category_id: str = Field(examples=["cafe"])


class ContractListItem(BaseModel):
    id: UUID = Field(examples=["00000000-0000-4000-8000-000000000004"])
    status: ContractStatus = Field(examples=["needs_review"])
    source: ContractSource = Field(
        description="upload는 계약서를 올려 분석한 계약, manual은 조건을 직접 입력한 계약(A41)",
        examples=["upload"],
    )
    diagnosis: ContractListDiagnosis | None = Field(description="연결 전이거나 연결이 풀리면 null")
    created_at: datetime = Field(examples=["2026-11-25T00:00:00Z"])
    expires_at: datetime = Field(
        description="계약 생성 후 30일. 진단 만료와 따로 계산한다",
        examples=["2026-12-25T00:00:00Z"],
    )


class ContractListResponse(BaseModel):
    items: list[ContractListItem]
    next_cursor: str | None = Field(description="마지막 쪽은 null")
    total: int = Field(
        ge=0, description="canceling·만료를 뺀 내 계약 전체 개수. 쪽과 관계없이 같은 값"
    )


class ContractDiagnosisLinkRequest(BaseModel):
    """A33 진단 연결·변경·해제."""

    model_config = ConfigDict(
        extra="forbid",
        # API 명세서 A33 요청 예시
        json_schema_extra={
            "examples": [
                {
                    "diagnosis_id": "00000000-0000-4000-8000-000000000001",
                    "same_place_confirmed": True,
                }
            ]
        },
    )

    # 빠뜨린 요청이 연결 해제가 되지 않게 기본값을 두지 않는다.
    diagnosis_id: UUID | None = Field(description="연결하거나 바꿀 진단. null이면 연결을 푼다")
    # 미확인은 422 same_place_unconfirmed여야 해서 생략을 받고 service가 검사한다.
    same_place_confirmed: StrictBool | None = Field(
        default=None,
        description="같은 자리의 진단인지 확인했는지 여부. 연결할 때는 true여야 하고, "
        "해제할 때는 보지 않는다",
    )


class ContractTermUpdate(BaseModel):
    term_key: TermKey
    # 키에 맞지 않는 값은 422 invalid_term이어야 해서 여기서 검증하지 않고 service가 검사한다.
    # 명세와 생성 타입에는 허용 형식이 그대로 나간다.
    confirmed_value: SkipValidation[TermValue | None] = Field(
        description=f"null은 확인 취소. {TERM_VALUE_DESCRIPTION}"
    )


def _unique_term_keys(terms: list[ContractTermUpdate]) -> list[ContractTermUpdate]:
    if len({term.term_key for term in terms}) != len(terms):
        raise ValueError("같은 조건 키를 두 번 보낼 수 없습니다")
    return terms


class ContractTermsUpdateRequest(BaseModel):
    terms: list[ContractTermUpdate] = Field(description="보낸 조건만 바꾼다. 빈 배열도 된다")
    complete: bool = Field(description="true면 확인을 마치고, false면 확인 중으로 둔다")

    @field_validator("terms")
    @classmethod
    def unique_term_keys(cls, terms: list[ContractTermUpdate]) -> list[ContractTermUpdate]:
        return _unique_term_keys(terms)


class ContractClauseCreateRequest(BaseModel):
    """A47 읽지 못한 특약 직접 추가."""

    text: str = Field(
        min_length=1,
        max_length=500,
        description="계약서에 있는데 목록에 없는 특약의 원문. 앞뒤 공백은 지운다",
    )
    page_no: int | None = Field(
        default=None, ge=1, le=10, description="특약이 있는 쪽. 모르면 생략한다(저장할 때 0)"
    )

    @field_validator("text")
    @classmethod
    def strip_text(cls, text: str) -> str:
        text = text.strip()
        if not text:
            raise ValueError("특약을 적어 주세요")
        return text


class ContractManualCreateRequest(BaseModel):
    """A41 계약서 직접 작성. 조건 형식은 A17과 같다."""

    model_config = ConfigDict(
        # API 명세서 A41 요청 예시
        json_schema_extra={
            "examples": [
                {
                    "terms": [
                        {"term_key": "monthly_rent", "confirmed_value": 2_700_000},
                        {"term_key": "start_date", "confirmed_value": "2026-12-01"},
                        {"term_key": "end_date", "confirmed_value": "2028-11-30"},
                    ],
                    "diagnosis_id": "00000000-0000-4000-8000-000000000001",
                }
            ]
        }
    )

    terms: list[ContractTermUpdate] = Field(
        description="입력한 조건. `monthly_rent`, `start_date`, `end_date`는 필수이고 "
        "`confirmed_value: null`은 입력하지 않은 것과 같다"
    )
    diagnosis_id: UUID | None = Field(
        default=None, description="진단 결과에서 만들면 그 진단 ID. 없으면 진단 연결 없이 만든다"
    )

    @field_validator("terms")
    @classmethod
    def unique_term_keys(cls, terms: list[ContractTermUpdate]) -> list[ContractTermUpdate]:
        return _unique_term_keys(terms)


# 상한 100억 원은 JS 안전 정수 범위를 지키기 위한 값이다(A09와 같다).
MAX_AMOUNT = 10_000_000_000


class ContractApplyExit(BaseModel):
    """A18 종료 조건. 규칙은 A13 `exit`와 같고, 직접 입력한 값이 확인한 계약값보다 우선한다."""

    model_config = ConfigDict(extra="forbid")

    month: int = Field(ge=1, le=120, description="종료 시점(개업 후 개월)", examples=[12])
    obligation_months: int = Field(
        ge=0, le=120, description="종료 후 남은 의무 개월 수", examples=[6]
    )
    restoration_cost: int | None = Field(
        default=None,
        ge=0,
        le=MAX_AMOUNT,
        description="없으면 확인한 계약값, 그것도 없으면 0과 가정 표시",
        examples=[5_000_000],
    )
    penalty_amount: int | None = Field(
        default=None,
        ge=0,
        le=MAX_AMOUNT,
        description="없으면 확인한 계약값, 그것도 없으면 0과 가정 표시",
    )
    penalty_covers_remaining_rent: bool | None = Field(
        default=None,
        description="true면 위약금과 남은 월세·관리비 중 큰 값, false면 둘 다 더함. "
        "모르면 큰 값과 확인 필요 가정을 표시",
    )


class ContractApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    exit: ContractApplyExit
