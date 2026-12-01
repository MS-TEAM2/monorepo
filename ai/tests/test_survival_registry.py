"""model_versions 등록(SCRUM-240)의 대조·제외·실패 처리. DB 없이 확인하며 데이터는 가짜 값이다.

실제 테이블에 넣는 확인은 PostGIS가 있는 `backend/tests/diagnoses/test_model_registry_db.py`에 있다.
"""

import hashlib
import json

import joblib
import pytest

from ai_core.survival import evaluate, registry
from ai_core.survival.baseline import METRICS_FILENAME, MODEL_FILENAME, sample_labels
from ai_core.survival.contract import CATEGORY_IDS
from ai_core.survival.model import main

# 접속할 수 없는 주소. 비밀번호가 출력에 남지 않는지도 확인한다.
UNREACHABLE = "postgresql://tester:do-not-print@127.0.0.1:1/registry"


def write_inputs(folder):
    """실제 라벨·피처와 같은 열을 가진 가짜 CSV."""
    labels, features = evaluate.sample_data(rows_per_year=1800)
    km = sample_labels(rows_per_category=len(labels) // len(CATEGORY_IDS))
    for column in ("duration_days", "km_sample", "category_id", "event"):
        labels[column] = km[column].to_numpy()
    paths = folder / "labels.csv", folder / "features.csv"
    labels.to_csv(paths[0], index=False, encoding="utf-8-sig")
    features.to_csv(paths[1], index=False, encoding="utf-8-sig")
    return ["--labels", str(paths[0]), "--features", str(paths[1])]


def evaluation_for(report: dict) -> dict:
    """`evaluate --final` 결과 가운데 등록에 쓰는 부분. 지표는 가짜 값이다."""
    return {
        "config": evaluate.config(),
        "data_sha256": report["data_sha256"],
        "selected": "logistic_spot",
        "final_passes": True,
        "replace_baseline": True,
        "service_method": "logistic",
        "stage": {
            "n": 100,
            "models": {
                "logistic_spot": {
                    "brier": 0.123456789,
                    "auc": 0.6,
                    "calibration": {"mean_gap": 0.01, "ece": 0.02},
                }
            },
        },
    }


@pytest.fixture(scope="module")
def trained(tmp_path_factory):
    folder = tmp_path_factory.mktemp("registry")
    inputs = write_inputs(folder)
    with pytest.MonkeyPatch.context() as patch:
        patch.delenv("DATABASE_URL", raising=False)
        assert main([*inputs, "--out", str(folder / "out")]) == 0
    report = json.loads((folder / "out" / METRICS_FILENAME).read_text(encoding="utf-8"))
    evaluation = folder / "final_report.json"
    evaluation.write_text(json.dumps(evaluation_for(report)), encoding="utf-8")
    return {
        "inputs": inputs,
        "model": folder / "out" / MODEL_FILENAME,
        "report": folder / "out" / METRICS_FILENAME,
        "evaluation": evaluation,
    }


@pytest.fixture(autouse=True)
def no_database(monkeypatch):
    """개발자의 DATABASE_URL이 테스트에 섞이지 않게 한다."""
    monkeypatch.delenv("DATABASE_URL", raising=False)


def changed_copy(path, folder, change):
    value = json.loads(path.read_text(encoding="utf-8"))
    change(value)
    copy = folder / path.name
    copy.write_text(json.dumps(value), encoding="utf-8")
    return copy


def test_entry_comes_from_model_file_and_reports(trained):
    entry = registry.build_entry(trained["model"], trained["report"], trained["evaluation"])

    assert entry.artifact_sha256 == hashlib.sha256(trained["model"].read_bytes()).hexdigest()
    assert entry.name.startswith("logistic-2023-")
    assert entry.data_until.isoformat() == "2026-11-01"  # 라벨의 가장 늦은 관측 종료일
    assert entry.metrics == {
        "12개월 Brier (2025 시험)": 0.12346,
        "12개월 AUC (2025 시험)": 0.6,
        "12개월 평균 차이 (2025 시험)": 0.01,
        "12개월 ECE (2025 시험)": 0.02,
        "12개월 평가 매장 수 (2025 시험)": 100,
    }


@pytest.mark.parametrize(
    "change",
    [
        lambda e: e["data_sha256"].update(labels="0" * 64),
        lambda e: e["data_sha256"].update(features="0" * 64),
        lambda e: e["config"].update(seed=1),
        lambda e: e["config"]["logistic"].update(C=2.0),
        lambda e: e.update(selected="logistic_addr"),
        lambda e: e.update(final_passes=False),
        lambda e: e.update(replace_baseline=False, service_method="km_baseline"),
        lambda e: e.pop("stage"),
    ],
)
def test_evaluation_of_other_data_or_setting_is_refused(trained, tmp_path, change):
    evaluation = changed_copy(trained["evaluation"], tmp_path, change)

    with pytest.raises(registry.RegistryError):
        registry.build_entry(trained["model"], trained["report"], evaluation)


@pytest.mark.parametrize(
    "change",
    [
        lambda r: r.update(model_version="logistic-other"),
        lambda r: r.update(train_n=r["train_n"] + 1),
        lambda r: r["coefficients"].update(intercept=r["coefficients"]["intercept"] + 0.001),
        lambda r: r["baseline"]["categories"]["cafe"].update(sample_size=1),
        lambda r: r.pop("data_sha256"),
        lambda r: r.pop("coefficients"),
    ],
)
def test_report_of_another_model_is_refused(trained, tmp_path, change):
    report = changed_copy(trained["report"], tmp_path, change)

    with pytest.raises(registry.RegistryError):
        registry.build_entry(trained["model"], report, trained["evaluation"])


@pytest.fixture
def calls(monkeypatch):
    seen = []
    monkeypatch.setattr(registry, "register_files", lambda *args: seen.append(args) or True)
    return seen


def test_training_registers_the_saved_file(trained, tmp_path, monkeypatch, calls):
    monkeypatch.setenv("DATABASE_URL", UNREACHABLE)
    out = tmp_path / "out"
    evaluation = ["--evaluation", str(trained["evaluation"])]

    assert main([*trained["inputs"], "--out", str(out), *evaluation]) == 0

    assert calls == [
        (UNREACHABLE, out / MODEL_FILENAME, out / METRICS_FILENAME, trained["evaluation"])
    ]


@pytest.mark.parametrize(
    ("database", "extra", "reason"),
    [
        (True, ["--no-register", "--evaluation"], "--no-register"),
        (True, [], "--evaluation 이 없습니다"),
        (False, ["--evaluation"], "DATABASE_URL 환경 변수가 없습니다"),
    ],
)
def test_training_says_why_it_did_not_register(
    trained, tmp_path, monkeypatch, capsys, calls, database, extra, reason
):
    if database:
        monkeypatch.setenv("DATABASE_URL", UNREACHABLE)
    if extra[-1:] == ["--evaluation"]:
        extra = [*extra, str(trained["evaluation"])]

    assert main([*trained["inputs"], "--out", str(tmp_path / "out"), *extra]) == 0

    assert calls == []
    assert reason in capsys.readouterr().err


def test_sample_training_never_registers(trained, monkeypatch, calls):
    monkeypatch.setenv("DATABASE_URL", UNREACHABLE)

    assert main(["--evaluation", str(trained["evaluation"])]) == 0

    assert calls == []


def test_wrong_evaluation_path_stops_before_training(trained, tmp_path):
    out = tmp_path / "out"

    with pytest.raises(SystemExit):
        main([*trained["inputs"], "--out", str(out), "--evaluation", str(tmp_path / "none.json")])

    assert not out.exists()


def test_failed_registration_keeps_model_files(trained, tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", UNREACHABLE)
    out = tmp_path / "out"
    evaluation = ["--evaluation", str(trained["evaluation"])]

    assert main([*trained["inputs"], "--out", str(out), *evaluation]) == 1

    assert (out / MODEL_FILENAME).is_file() and (out / METRICS_FILENAME).is_file()
    printed = capsys.readouterr()
    assert "대상 DB: 127.0.0.1:1/registry" in printed.err
    assert "registry register" in printed.err
    assert "do-not-print" not in printed.out + printed.err
    json.loads(printed.out)  # stdout은 보고서만 담는다


@pytest.mark.parametrize("url", ["not a url do-not-print", UNREACHABLE])
def test_command_fails_without_printing_the_address(trained, monkeypatch, capsys, url):
    monkeypatch.setenv("DATABASE_URL", url)

    assert registry.main(["activate", "--model", str(trained["model"])]) == 1

    assert "do-not-print" not in capsys.readouterr().err


def test_command_needs_database_url(trained):
    assert registry.main(["activate", "--model", str(trained["model"])]) == 1


def test_other_kind_of_model_file_is_refused(trained, tmp_path):
    baseline_only = tmp_path / MODEL_FILENAME
    joblib.dump(joblib.load(trained["model"]).baseline, baseline_only)

    with pytest.raises(registry.RegistryError, match="서비스 생존모델"):
        registry.build_entry(baseline_only, trained["report"], trained["evaluation"])
