"""배포 단계의 생존 모델 판정(SCRUM-243). az·HTTP·시계는 가짜이며 Azure를 부르지 않는다."""

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "deploy" / "survival_model.py"
spec = importlib.util.spec_from_file_location("survival_model_deploy", SCRIPT)
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

SHA = "a" * 64
OTHER = "b" * 64
REVISION = "api--r10-1"
PREVIOUS = "api--r9-1"
IMAGE = "ghcr.io/org/repo/backend:abc"

FULL = {
    "SURVIVAL_AML_MODEL_NAME": "survival",
    "SURVIVAL_AML_MODEL_VERSION": "2",
    "SURVIVAL_MODEL_SHA256": SHA,
    "AML_WORKSPACE": "workspace",
    "ACTIVATE_JOB": "job-activate",
}


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


def sequence(*answers):
    """부를 때마다 다음 답을 준다. 마지막 답은 계속 쓰고 예외는 던진다."""
    items = list(answers)

    def take():
        item = items.pop(0) if len(items) > 1 else items[0]
        if isinstance(item, Exception):
            raise item
        return item

    return take


def revision_state(provisioning="Provisioned", running="Running", fqdn="rev.example.com"):
    return json.dumps({"fqdn": fqdn, "provisioning": provisioning, "running": running})


def run_verify(*, sha256=SHA, states=None, ready=None, health=None):
    clock = Clock()
    states = states or sequence(revision_state())
    ready = ready or sequence(REVISION)
    health = health or sequence({"status": "ok", "survival_model_sha256": SHA})
    urls = []

    def az(*args):
        return states() if "revision" in args else ready()

    def fetch(url):
        urls.append(url)
        return health()

    deploy.verify_revision(
        app="api",
        resource_group="rg",
        revision=REVISION,
        sha256=sha256,
        az=az,
        fetch=fetch,
        clock=clock,
        sleep=clock.sleep,
    )
    return urls


# ---------- 설정 ----------


def test_no_model_settings_deploys_without_model():
    # 워크스페이스는 model.joblib 단계도 쓰므로 있어도 생존 모델 설정으로 보지 않는다.
    assert deploy.check_config({"AML_WORKSPACE": "workspace"}) is False


def test_full_settings_enable_model():
    assert deploy.check_config(FULL) is True


@pytest.mark.parametrize("missing", list(FULL))
def test_partial_settings_fail(missing):
    with pytest.raises(deploy.DeployError, match=missing):
        deploy.check_config({**FULL, missing: ""})


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("SURVIVAL_AML_MODEL_VERSION", "latest"),
        ("SURVIVAL_MODEL_SHA256", SHA.upper()),
        ("SURVIVAL_MODEL_SHA256", SHA[:-1]),
    ],
)
def test_malformed_settings_fail(name, value):
    with pytest.raises(deploy.DeployError, match=name):
        deploy.check_config({**FULL, name: value})


def test_config_command_prints_only_output_line_to_stdout(monkeypatch, capsys):
    for name in FULL:
        monkeypatch.delenv(name, raising=False)

    assert deploy.main(["config"]) == 0
    assert capsys.readouterr().out == "enabled=false\n"


def test_invalid_config_command_exits_1(monkeypatch, capsys):
    for name in FULL:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("SURVIVAL_MODEL_SHA256", SHA)

    assert deploy.main(["config"]) == 1
    assert capsys.readouterr().out == ""


# ---------- 파일 ----------


def downloaded(root, *folders, content=b"model"):
    for folder in folders:
        path = root / folder / "survival.joblib"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)


def test_matching_file_is_copied(tmp_path):
    downloaded(tmp_path / "download", "name/model")

    placed = deploy.place_model(
        tmp_path / "download", tmp_path / "artifacts", hashlib.sha256(b"model").hexdigest()
    )

    assert placed == tmp_path / "artifacts" / "survival.joblib"
    assert placed.read_bytes() == b"model"


def test_different_file_is_not_copied(tmp_path):
    downloaded(tmp_path / "download", "name")

    with pytest.raises(deploy.DeployError, match="해시"):
        deploy.place_model(tmp_path / "download", tmp_path / "artifacts", SHA)

    assert not (tmp_path / "artifacts").exists()


@pytest.mark.parametrize("folders", [(), ("a", "b")])
def test_zero_or_many_model_files_fail(tmp_path, folders):
    downloaded(tmp_path / "download", *folders)

    with pytest.raises(deploy.DeployError, match=f"{len(folders)}개"):
        deploy.place_model(tmp_path / "download", tmp_path / "artifacts", SHA)


# ---------- 새 리비전 확인 ----------


def test_verify_calls_the_new_revision_address():
    assert run_verify() == ["https://rev.example.com/health"]


def test_verify_waits_until_new_revision_is_ready():
    urls = run_verify(
        states=sequence(deploy.DeployError("not found"), revision_state("Provisioning")),
        ready=sequence(PREVIOUS, PREVIOUS, REVISION),
    )

    assert len(urls) == 1


def test_previous_revision_staying_ready_fails_without_calling_health():
    with pytest.raises(deploy.DeployError, match="준비되지 않았습니다"):
        run_verify(
            ready=sequence(PREVIOUS),
            health=sequence(AssertionError("이전 리비전의 응답으로 판정하면 안 됩니다")),
        )


@pytest.mark.parametrize("field", ["provisioning", "running"])
def test_failed_revision_fails_at_once(field):
    with pytest.raises(deploy.DeployError, match="실패했습니다"):
        run_verify(states=sequence(revision_state(**{field: "Failed"})))


def test_health_errors_are_retried():
    urls = run_verify(
        health=sequence(
            TimeoutError(),
            ValueError(),
            {"status": "ok", "survival_model_sha256": SHA},
        )
    )

    assert len(urls) == 3


def test_health_never_answering_fails():
    with pytest.raises(deploy.DeployError, match="/health"):
        run_verify(health=sequence(OSError()))


@pytest.mark.parametrize("loaded", [None, OTHER])
def test_model_not_loaded_or_different_hash_fails(loaded):
    with pytest.raises(deploy.DeployError, match="로드한 생존 모델이 다릅니다"):
        run_verify(health=sequence({"status": "ok", "survival_model_sha256": loaded}))


def test_health_without_hash_field_fails_even_without_model():
    with pytest.raises(deploy.DeployError, match="예상과 다릅니다"):
        run_verify(sha256=None, health=sequence({"status": "ok"}))


def test_deploy_without_model_expects_no_hash():
    run_verify(sha256=None, health=sequence({"status": "ok", "survival_model_sha256": None}))

    with pytest.raises(deploy.DeployError):
        run_verify(sha256=None)


# ---------- 활성화 ----------


def run_activate(statuses, execution="job-activate-abc"):
    clock = Clock()
    calls = []

    def az(*args):
        calls.append(args)
        if "execution" in args:
            return statuses()
        return execution if "start" in args else ""

    deploy.activate_model(
        job="job-activate",
        resource_group="rg",
        image=IMAGE,
        az=az,
        clock=clock,
        sleep=clock.sleep,
    )
    return calls


def test_activation_updates_image_before_start_and_waits_for_success():
    calls = run_activate(sequence("Running", deploy.DeployError("temporary"), "Succeeded"))

    assert [call[2] for call in calls[:3]] == ["update", "start", "execution"]
    assert IMAGE in calls[0]
    assert len(calls) == 5


@pytest.mark.parametrize("status", ["Failed", "Stopped", "Degraded"])
def test_activation_failure_fails(status):
    with pytest.raises(deploy.DeployError, match=status):
        run_activate(sequence(status))


def test_activation_that_never_finishes_fails():
    with pytest.raises(deploy.DeployError, match="확인하지 못했습니다"):
        run_activate(sequence("Running"))


def test_activation_without_execution_name_fails():
    with pytest.raises(deploy.DeployError, match="실행 이름"):
        run_activate(sequence("Succeeded"), execution="")


def test_failing_command_exits_1(monkeypatch):
    def broken(*args, **kwargs):
        raise deploy.DeployError("x")

    monkeypatch.setattr(deploy, "activate_model", broken)

    assert deploy.main(["activate", "--job", "j", "--image", IMAGE, "--resource-group", "rg"]) == 1
