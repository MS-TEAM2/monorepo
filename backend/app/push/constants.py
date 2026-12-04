"""푸시 알림 문구와 발송 규칙(기획서 4장 S06 F18·F19). 알림에는 고정 문구만 쓴다."""

from datetime import timedelta, timezone

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
# Expo가 한 요청에 받는 최대 메시지 수
EXPO_BATCH_SIZE = 100
EXPO_TIMEOUT_SECONDS = 10.0

# 정기 알림은 한국 시간 기준이다. 마지막 발송은 20시이고 21시부터 다음 날 8시까지는 보내지 않는다
# (야간 전송 제한 법률 확인 전 제안값, 기획서 14장).
KST = timezone(timedelta(hours=9))
REMINDER_FIRST_HOUR = 9
REMINDER_LAST_HOUR = 20

# 알림 종류. 앱이 이 값으로 이동할 화면을 정한다. 서버는 주소를 보내지 않는다.
KIND_CONTRACT_RESULT = "contract_result"
KIND_HOURLY_REMINDER = "hourly_reminder"

CONTRACT_COMPLETED = ("계약서 분석이 끝났어요", "조건을 확인해 보세요")
CONTRACT_FAILED = ("계약서를 분석하지 못했어요", "다시 올려 주세요")
HOURLY_REMINDER = ("전지적창업시점", "사장님, 창업하실 시간입니다~")
