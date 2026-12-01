"""`deploy.yml`이 생존 모델을 이미지에 넣고, 배포를 확인한 뒤 사용 모델로 지정하는 단계 (SCRUM-243).

순서: config(설정 확인) → place(내려받은 파일 확인) → 이미지 빌드·배포 → verify(새 리비전 확인)
→ activate(Container Apps Job 실행). 실패하면 종료 코드 1이라 뒤 단계가 돌지 않는다.
GitHub 러너의 python3 로 바로 실행하므로 표준 라이브러리만 쓴다.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

MODEL_FILENAME = "survival.joblib"
# 아래 제한 시간과 간격은 측정한 값이 아니라 시작값이다.
VERIFY_TIMEOUT_SECONDS = 600
ACTIVATE_TIMEOUT_SECONDS = 600
POLL_SECONDS = 10
COMMAND_TIMEOUT_SECONDS = 120
HTTP_TIMEOUT_SECONDS = 60

# 셋이 모두 있어야 생존 모델을 넣는다. 모두 비어 있으면 모델 없이 배포한다.
MODEL_SETTINGS = (
    "SURVIVAL_AML_MODEL_NAME",
    "SURVIVAL_AML_MODEL_VERSION",
    "SURVIVAL_MODEL_SHA256",
)
# 모델을 넣을 때 함께 필요한 설정
REQUIRED_WITH_MODEL = ("AML_WORKSPACE", "ACTIVATE_JOB")
SHA256_PATTERN = re.compile(r"[0-9a-f]{64}")
FINISHED_BADLY = {"Failed", "Stopped", "Degraded"}


class DeployError(Exception):
    """워크플로를 실패시키는 이유."""


def say(message: str, stream=None) -> None:
    print(message, file=stream or sys.stdout, flush=True)  # noqa: T201 - 워크플로 로그가 출력이다


def check_config(env) -> bool:
    """생존 모델을 넣으면 True, 넣지 않으면 False. 일부만 있거나 형식이 틀리면 실패다."""
    values = {name: env.get(name, "").strip() for name in MODEL_SETTINGS}
    if not any(values.values()):
        return False
    missing = [name for name, value in values.items() if not value]
    missing += [name for name in REQUIRED_WITH_MODEL if not env.get(name, "").strip()]
    if missing:
        raise DeployError(f"생존 모델 설정이 일부만 있습니다. 없는 값: {', '.join(missing)}")
    if not values["SURVIVAL_AML_MODEL_VERSION"].isdigit():
        raise DeployError("SURVIVAL_AML_MODEL_VERSION 은 숫자로 지정합니다")
    if not SHA256_PATTERN.fullmatch(values["SURVIVAL_MODEL_SHA256"]):
        raise DeployError("SURVIVAL_MODEL_SHA256 은 소문자 16진수 64자입니다")
    return True


def place_model(download_dir: Path, dest_dir: Path, sha256: str) -> Path:
    """내려받은 폴더에서 모델 파일 하나를 찾아 해시가 같을 때만 이미지에 들어갈 위치로 복사한다."""
    found = sorted(download_dir.rglob(MODEL_FILENAME))
    if len(found) != 1:
        raise DeployError(f"내려받은 모델에 {MODEL_FILENAME} 이 {len(found)}개입니다 (1개여야 함)")
    digest = hashlib.sha256(found[0].read_bytes()).hexdigest()
    if digest != sha256:
        raise DeployError(f"내려받은 파일의 해시가 다릅니다: 지정 {sha256}, 파일 {digest}")
    dest_dir.mkdir(parents=True, exist_ok=True)
    return Path(shutil.copyfile(found[0], dest_dir / MODEL_FILENAME))


def run_az(*args: str) -> str:
    try:
        # 인자는 워크플로가 정한 값이고 셸을 거치지 않는다.
        done = subprocess.run(  # noqa: S603
            ["az", *args, "--only-show-errors"],  # noqa: S607
            capture_output=True,
            text=True,
            check=True,
            timeout=COMMAND_TIMEOUT_SECONDS,
        )
    except subprocess.CalledProcessError as error:
        raise DeployError(f"az {' '.join(args[:3])} 실패: {error.stderr.strip()[-500:]}") from None
    except subprocess.TimeoutExpired:
        raise DeployError(f"az {' '.join(args[:3])} 이 제한 시간 안에 끝나지 않았습니다") from None
    return done.stdout.strip()


def fetch_json(url: str) -> dict:
    # 주소는 verify_revision 이 https:// 로 만든다.
    with urllib.request.urlopen(url, timeout=HTTP_TIMEOUT_SECONDS) as response:  # noqa: S310
        return json.load(response)


def verify_revision(
    *,
    app: str,
    resource_group: str,
    revision: str,
    sha256: str | None,
    az=run_az,
    fetch=fetch_json,
    clock=time.monotonic,
    sleep=time.sleep,
) -> None:
    """새 리비전이 준비되고, 그 리비전이 지정한 파일을 로드했는지 확인한다.

    앱 공용 주소는 새 리비전이 실패해도 이전 리비전이 답하므로 새 리비전의 주소를 부른다.
    `sha256`이 None이면 생존 모델을 넣지 않은 배포라 로드한 해시도 없어야 한다.
    """
    target = ("--name", app, "--resource-group", resource_group)
    deadline = clock() + VERIFY_TIMEOUT_SECONDS
    waiting_for = "새 리비전 상태를 아직 읽지 못했습니다"
    while clock() < deadline:
        try:
            state = json.loads(
                az(
                    "containerapp",
                    "revision",
                    "show",
                    *target,
                    "--revision",
                    revision,
                    "--query",
                    "{fqdn:properties.fqdn,provisioning:properties.provisioningState,"
                    "running:properties.runningState}",
                    "-o",
                    "json",
                )
            )
            ready = az(
                "containerapp",
                "show",
                *target,
                "--query",
                "properties.latestReadyRevisionName",
                "-o",
                "tsv",
            )
        except DeployError as error:
            waiting_for = str(error)
            sleep(POLL_SECONDS)
            continue
        if "Failed" in (state.get("provisioning"), state.get("running")):
            raise DeployError(f"새 리비전이 실패했습니다: {revision}")
        if ready != revision or not state.get("fqdn"):
            waiting_for = f"새 리비전이 준비되지 않았습니다 (준비된 리비전: {ready})"
            sleep(POLL_SECONDS)
            continue
        try:
            health = fetch(f"https://{state['fqdn']}/health")
        except (OSError, ValueError) as error:  # HTTP 오류·시간 초과·JSON이 아닌 응답
            waiting_for = f"/health 응답을 받지 못했습니다 ({type(error).__name__})"
            sleep(POLL_SECONDS)
            continue
        if health.get("status") != "ok" or "survival_model_sha256" not in health:
            raise DeployError("새 리비전의 /health 응답이 예상과 다릅니다")
        # 서버는 요청을 받기 전에 모델 확인을 마치므로 다르면 기다리지 않고 실패한다.
        loaded = health["survival_model_sha256"]
        if loaded != sha256:
            raise DeployError(
                f"로드한 생존 모델이 다릅니다: 배포 {sha256 or '없음'}, 로드 {loaded or '없음'}. "
                "로드가 '없음'이면 서버 로그에서 등록 여부 확인 경고를 봅니다"
            )
        return
    raise DeployError(f"제한 시간 안에 새 리비전을 확인하지 못했습니다. {waiting_for}")


def activate_model(
    *,
    job: str,
    resource_group: str,
    image: str,
    az=run_az,
    clock=time.monotonic,
    sleep=time.sleep,
) -> None:
    """배포한 이미지로 Job을 실행하고 성공할 때까지 확인한다.

    Job은 이미지 안의 파일 해시로 `model_versions`의 사용 모델을 옮긴다. 이미 사용 중이면 그대로
    성공하므로 다시 실행해도 된다.
    """
    target = ("--name", job, "--resource-group", resource_group)
    az("containerapp", "job", "update", *target, "--image", image, "-o", "none")
    execution = az("containerapp", "job", "start", *target, "--query", "name", "-o", "tsv")
    if not execution:
        raise DeployError("활성화 Job의 실행 이름을 받지 못했습니다")
    say(f"활성화 Job 실행: {execution}")
    deadline = clock() + ACTIVATE_TIMEOUT_SECONDS
    last = "상태를 아직 읽지 못했습니다"
    while clock() < deadline:
        try:
            status = az(
                "containerapp",
                "job",
                "execution",
                "show",
                *target,
                "--job-execution-name",
                execution,
                "--query",
                "properties.status",
                "-o",
                "tsv",
            )
        except DeployError as error:
            last = str(error)
        else:
            if status == "Succeeded":
                return
            if status in FINISHED_BADLY:
                raise DeployError(
                    f"사용 모델 지정에 실패했습니다: {execution} ({status}). Job 로그를 확인합니다"
                )
            last = f"상태 {status}"
        sleep(POLL_SECONDS)
    raise DeployError(f"활성화 Job의 결과를 확인하지 못했습니다: {execution}. {last}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("config", help="설정을 확인하고 enabled=true|false 를 출력")
    place = commands.add_parser("place", help="내려받은 파일의 해시를 확인해 복사")
    place.add_argument("--download-dir", type=Path, required=True)
    place.add_argument("--dest-dir", type=Path, required=True)
    place.add_argument("--sha256", required=True)
    verify = commands.add_parser("verify", help="새 리비전과 로드한 해시를 확인")
    verify.add_argument("--app", required=True)
    verify.add_argument("--revision", required=True)
    verify.add_argument("--sha256", default="", help="비우면 생존 모델이 없어야 한다")
    activate = commands.add_parser("activate", help="활성화 Job 실행")
    activate.add_argument("--job", required=True)
    activate.add_argument("--image", required=True)
    for command in (verify, activate):
        command.add_argument("--resource-group", required=True)
    args = parser.parse_args(argv)

    try:
        if args.command == "config":
            # stdout 은 워크플로가 $GITHUB_OUTPUT 에 그대로 붙인다.
            enabled = check_config(os.environ)
            say(f"enabled={str(enabled).lower()}")
            if not enabled:
                say("생존 모델 설정이 없어 모델 없이 배포합니다", sys.stderr)
        elif args.command == "place":
            say(f"배포할 생존 모델: {place_model(args.download_dir, args.dest_dir, args.sha256)}")
        elif args.command == "verify":
            verify_revision(
                app=args.app,
                resource_group=args.resource_group,
                revision=args.revision,
                sha256=args.sha256.strip() or None,
            )
            say(f"새 리비전 확인: {args.revision}")
        else:
            activate_model(job=args.job, resource_group=args.resource_group, image=args.image)
            say("사용 모델 지정을 마쳤습니다")
    except DeployError as error:
        say(f"실패: {error}", sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
