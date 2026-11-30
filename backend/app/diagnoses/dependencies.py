from typing import Annotated

from fastapi import Depends, Request

from ai_core.survival.contract import SurvivalModel


def get_survival_model(request: Request) -> SurvivalModel | None:
    """lifespan에서 읽은 생존 모델. 파일이 없으면 None이고 진단은 확률 없이 동작한다."""
    return request.app.state.survival_model


SurvivalModelDep = Annotated[SurvivalModel | None, Depends(get_survival_model)]
