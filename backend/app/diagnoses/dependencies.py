from typing import Annotated

from fastapi import Depends, Request

from ai_core.survival.contract import SurvivalModel


async def get_survival_model(request: Request) -> SurvivalModel | None:
    """등록을 확인한 생존 모델. 쓸 수 있는 파일이 없으면 None이고 진단은 확률 없이 동작한다.

    DB 장애로 아직 확인하지 못했으면 다시 확인하고, 또 실패하면 503이다.
    라우트에서는 `CurrentUser`보다 뒤에 선언해 로그인하지 않은 요청이 확인을 일으키지 않게 한다.
    """
    return await request.app.state.survival_model.get()


SurvivalModelDep = Annotated[SurvivalModel | None, Depends(get_survival_model)]
