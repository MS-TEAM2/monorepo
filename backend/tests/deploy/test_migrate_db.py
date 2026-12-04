"""배포 전 DB 마이그레이션 단계(SCRUM-266). az 와 시계는 가짜이며 Azure를 부르지 않는다."""

import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "deploy" / "migrate_db.py"
spec = importlib.util.spec_from_file_location("migrate_db_deploy", SCRIPT)
migrate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migrate)

IMAGE = "ghcr.io/org/repo/backend:abc"
JOB = "job-migrate"
GROUP = "rg"
EXECUTION = "job-migrate-x1"


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


class FakeAz:
    """명령을 기록하고 실행 상태를 차례로 돌려준다. 마지막 상태는 계속 쓰고 예외는 던진다."""

    def __init__(self, statuses, execution=EXECUTION):
        self.statuses = list(statuses)
        self.execution = execution
        self.calls = []

    def __call__(self, *args):
        self.calls.append(args)
        if args[:3] == ("containerapp", "job", "update"):
            return ""
        if args[:3] == ("containerapp", "job", "start"):
            return self.execution
        item = self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]
        if isinstance(item, Exception):
            raise item
        return item


def run(az, clock=None):
    clock = clock or Clock()
    migrate.run_migration(
        job=JOB, resource_group=GROUP, image=IMAGE, az=az, clock=clock, sleep=clock.sleep
    )


def test_runs_job_with_new_image_and_waits_for_success():
    az = FakeAz(["Running", "Running", "Succeeded"])
    run(az)
    assert az.calls[0][:3] == ("containerapp", "job", "update")
    assert IMAGE in az.calls[0]
    assert az.calls[1][:3] == ("containerapp", "job", "start")
    assert sum(call[:3] == ("containerapp", "job", "execution") for call in az.calls) == 3


def test_succeeds_at_once_when_already_latest():
    az = FakeAz(["Succeeded"])
    run(az)
    assert len(az.calls) == 3


@pytest.mark.parametrize("status", ["Failed", "Stopped", "Degraded"])
def test_failed_job_fails_the_step(status):
    with pytest.raises(migrate.DeployError, match="새 리비전은 배포하지 않았습니다"):
        run(FakeAz(["Running", status]))


def test_missing_execution_name_fails():
    with pytest.raises(migrate.DeployError, match="실행 이름"):
        run(FakeAz(["Succeeded"], execution=""))


def test_timeout_fails():
    with pytest.raises(migrate.DeployError, match="확인하지 못했습니다"):
        run(FakeAz(["Running"]))


def test_keeps_polling_after_a_status_read_error():
    az = FakeAz([migrate.DeployError("az 일시 오류"), "Succeeded"])
    run(az)


def test_timeout_reports_last_read_error():
    with pytest.raises(migrate.DeployError, match="일시 오류"):
        run(FakeAz([migrate.DeployError("az 일시 오류")]))


def test_main_returns_1_on_failure(monkeypatch, capsys):
    def fail(**_):
        raise migrate.DeployError("boom")

    monkeypatch.setattr(migrate, "run_migration", fail)
    code = migrate.main(["--job", JOB, "--image", IMAGE, "--resource-group", GROUP])
    assert code == 1
    assert "boom" in capsys.readouterr().err


def test_main_returns_0_on_success(monkeypatch):
    monkeypatch.setattr(migrate, "run_migration", lambda **_: None)
    assert migrate.main(["--job", JOB, "--image", IMAGE, "--resource-group", GROUP]) == 0


# --- 마이그레이션 변경이 없으면 건너뛰기 (SCRUM-357) ---

DEPLOYED = "a" * 40


class SkipAz:
    def __init__(self, image=f"ghcr.io/org/repo/backend:{DEPLOYED}", error=None):
        self.image = image
        self.error = error
        self.calls = []

    def __call__(self, *args):
        self.calls.append(args)
        if self.error:
            raise self.error
        return self.image


class FakeGit:
    def __init__(self, output="", error=None):
        self.output = output
        self.error = error
        self.calls = []

    def __call__(self, *args):
        self.calls.append(args)
        if self.error:
            raise self.error
        return self.output


def reason(az, git):
    return migrate.skip_reason(app="app", resource_group=GROUP, az=az, git=git)


def test_skips_when_no_migration_files_changed_since_deployed_commit():
    git = FakeGit("")
    assert DEPLOYED[:7] in reason(SkipAz(), git)
    assert git.calls == [("diff", "--name-only", DEPLOYED, "HEAD", "--", *migrate.MIGRATION_PATHS)]


def test_runs_when_migration_file_changed():
    assert reason(SkipAz(), FakeGit("backend/migrations/versions/0012_x.py\n")) is None


def test_runs_when_deployed_image_cannot_be_read():
    git = FakeGit("")
    assert reason(SkipAz(error=migrate.DeployError("az 실패")), git) is None
    assert git.calls == []


@pytest.mark.parametrize(
    "image", ["", "ghcr.io/org/repo/backend:latest", "ghcr.io/org/repo/backend:abc"]
)
def test_runs_when_image_tag_is_not_a_commit_sha(image):
    assert reason(SkipAz(image=image), FakeGit("")) is None


def test_runs_when_deployed_commit_is_not_in_history():
    error = migrate.subprocess.CalledProcessError(128, ["git"], stderr="bad object")
    assert reason(SkipAz(), FakeGit(error=error)) is None


def test_main_skips_without_starting_the_job(monkeypatch, capsys):
    monkeypatch.setattr(migrate, "skip_reason", lambda **_: "변경 없음")

    def fail(**_):
        raise AssertionError("Job을 실행하면 안 된다")

    monkeypatch.setattr(migrate, "run_migration", fail)
    code = migrate.main(["--job", JOB, "--image", IMAGE, "--resource-group", GROUP, "--app", "app"])
    assert code == 0
    assert "건너뜁니다" in capsys.readouterr().out


def test_main_runs_job_when_not_skippable(monkeypatch):
    monkeypatch.setattr(migrate, "skip_reason", lambda **_: None)
    called = []
    monkeypatch.setattr(migrate, "run_migration", lambda **kw: called.append(kw))
    code = migrate.main(["--job", JOB, "--image", IMAGE, "--resource-group", GROUP, "--app", "app"])
    assert code == 0
    assert len(called) == 1
