from typing import Literal

from pydantic import BaseModel, Field

EXPO_ID_PATTERN = r"^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]+\]$"


class PushDeviceRequest(BaseModel):
    expo_push_token: str = Field(
        min_length=20,
        max_length=200,
        pattern=EXPO_ID_PATTERN,
        description="앱이 받은 Expo 푸시 토큰",
        examples=["ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]"],
    )
    platform: Literal["ios"] = Field(description="iPhone만 등록할 수 있다", examples=["ios"])


class PushDeviceDeleteRequest(BaseModel):
    expo_push_token: str = Field(
        min_length=20,
        max_length=200,
        pattern=EXPO_ID_PATTERN,
        description="해제할 Expo 푸시 토큰",
        examples=["ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]"],
    )


class PushSettingsRequest(BaseModel):
    hourly_reminder: bool = Field(description="정기 알림을 받을지", examples=[False])


class PushSettingsResponse(BaseModel):
    registered: bool = Field(description="푸시를 받을 iPhone이 등록돼 있는지", examples=[True])
    hourly_reminder: bool = Field(
        description="정기 알림을 받는지. 등록한 기기가 없으면 false", examples=[True]
    )
