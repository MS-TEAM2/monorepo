"""`deploy.yml`이 새 이미지를 배포하기 전에 DB 마이그레이션을 적용하는 단계 (SCRUM-266).

순서: 이미지 빌드 → migrate(Container Apps Job 실행) → 새 리비전 배포. 실패하면 종료 코드 1이라
뒤 단계가 돌지 않아 새 리비전이 만들어지지 않는다. DB 주소는 Job이 Key Vault 참조로 받으므로
GitHub 러너는 읽지 않고, 이 스크립트는 Job 이름·이미지·실행 상태만 다룬다.
GitHub 러너의 python3 로 바로 실행하므로 표준 라이브러리만 쓴다.
"""

import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from survival_model import (  # noqa: E402
    FINISHED_BADLY,
    POLL_SECONDS,
    DeployError,
    run_az,
    say,
)

# 제한 시간은 측정한 값이 아니라 시작값이다. 길어지면 Job의 replicaTimeout과 함께 늘린다.
MIGRATE_TIMEOUT_SECONDS = 900


def run_migration(
    *,
    job: str,
    resource_group: str,
    image: str,
    az=run_az,
    clock=time.monotonic,
    sleep=time.sleep,
) -> None:
    """배포할 이미지로 Job을 실행해 `alembic upgrade head`가 끝날 때까지 확인한다.

    이미 최신이면 DB를 바꾸지 않고 성공하므로 다시 실행해도 된다. 이미지에 새 마이그레이션 파일이
    들어 있어야 하므로 Job의 이미지는 배포할 이미지로 바꿔서 실행한다.
    """
    target = ("--name", job, "--resource-group", resource_group)
    az("containerapp", "job", "update", *target, "--image", image, "-o", "none")
    execution = az("containerapp", "job", "start", *target, "--query", "name", "-o", "tsv")
    if not execution:
        raise DeployError("마이그레이션 Job의 실행 이름을 받지 못했습니다")
    say(f"마이그레이션 Job 실행: {execution}")
    deadline = clock() + MIGRATE_TIMEOUT_SECONDS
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
                    f"DB 마이그레이션에 실패했습니다: {execution} ({status}). "
                    "새 리비전은 배포하지 않았습니다. Job 로그를 확인합니다"
                )
            last = f"상태 {status}"
        sleep(POLL_SECONDS)
    raise DeployError(
        f"마이그레이션 Job의 결과를 확인하지 못했습니다: {execution}. {last}. "
        "새 리비전은 배포하지 않았습니다"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--job", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--resource-group", required=True)
    args = parser.parse_args(argv)
    try:
        run_migration(job=args.job, resource_group=args.resource_group, image=args.image)
    except DeployError as error:
        say(f"실패: {error}", sys.stderr)
        return 1
    say("DB 마이그레이션을 마쳤습니다")
    return 0


if __name__ == "__main__":
    sys.exit(main())
