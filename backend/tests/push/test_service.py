"""푸시 발송의 Expo 호출, 응답 처리, 정기 알림 시간대. DB가 필요한 규칙은 test_push_db.py."""

import asyncio
import json
import logging
from datetime import UTC, datetime

import httpx2
import pytest

from app.push import constants, service

TOKEN_A = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]"
TOKEN_B = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]"


def client_with(handler) -> httpx2.AsyncClient:
    return httpx2.AsyncClient(transport=httpx2.MockTransport(handler))


def send(handler, messages):
    async def main():
        async with client_with(handler) as http:
            return await service._send(http, messages)

    return asyncio.run(main())


def test_send_posts_fixed_messages_and_returns_unregistered_tokens():
    sent = []

    def handler(request):
        sent.append(json.loads(request.content))
        return httpx2.Response(
            200,
            json={
                "data": [
                    {"status": "ok", "id": "1"},
                    {
                        "status": "error",
                        "message": "gone",
                        "details": {"error": "DeviceNotRegistered"},
                    },
                ]
            },
        )

    messages = [
        service._message(TOKEN_A, constants.HOURLY_REMINDERS[9][:2], {"kind": "hourly_reminder"}),
        service._message(TOKEN_B, constants.HOURLY_REMINDERS[9][:2], {"kind": "hourly_reminder"}),
    ]

    assert send(handler, messages) == [TOKEN_B]
    assert sent == [messages]
    assert messages[0]["body"] == constants.HOURLY_REMINDERS[9][1]


def test_send_splits_into_batches_of_100():
    sizes = []

    def handler(request):
        batch = json.loads(request.content)
        sizes.append(len(batch))
        return httpx2.Response(200, json={"data": [{"status": "ok"}] * len(batch)})

    messages = [service._message(TOKEN_A, constants.HOURLY_REMINDERS[9][:2], {})] * 250

    send(handler, messages)

    assert sizes == [100, 100, 50]


def test_send_continues_after_a_failed_batch_and_logs_no_token(caplog):
    calls = []

    def handler(request):
        calls.append(1)
        if len(calls) == 1:
            return httpx2.Response(500)
        batch = json.loads(request.content)
        return httpx2.Response(200, json={"data": [{"status": "ok"}] * len(batch)})

    messages = [service._message(TOKEN_A, constants.HOURLY_REMINDERS[9][:2], {})] * 150

    with caplog.at_level(logging.WARNING):
        assert send(handler, messages) == []

    assert len(calls) == 2
    assert TOKEN_A not in caplog.text


def test_send_survives_a_malformed_response():
    def handler(request):
        return httpx2.Response(200, text="not json")

    assert send(handler, [service._message(TOKEN_A, constants.HOURLY_REMINDERS[9][:2], {})]) == []


def test_send_adds_the_access_token_only_when_configured(monkeypatch):
    from pydantic import SecretStr

    headers = []

    def handler(request):
        headers.append(request.headers.get("authorization"))
        return httpx2.Response(200, json={"data": [{"status": "ok"}]})

    messages = [service._message(TOKEN_A, constants.HOURLY_REMINDERS[9][:2], {})]
    send(handler, messages)
    monkeypatch.setattr(service.settings, "expo_access_token", SecretStr("secret-value"))
    send(handler, messages)

    assert headers == [None, "Bearer secret-value"]


@pytest.mark.parametrize(
    ("utc", "sends"),
    [
        # 한국 시간으로 8시 59분은 보내지 않고 9시부터 20시까지 보내며 21시는 보내지 않는다.
        (datetime(2026, 12, 3, 23, 59, tzinfo=UTC), False),
        (datetime(2026, 12, 4, 0, 0, tzinfo=UTC), True),
        (datetime(2026, 12, 4, 11, 30, tzinfo=UTC), True),
        (datetime(2026, 12, 4, 12, 0, tzinfo=UTC), False),
        (datetime(2026, 12, 4, 18, 0, tzinfo=UTC), False),
    ],
)
def test_hourly_reminder_only_runs_inside_the_daytime_window(utc, sends):
    opened = []

    def factory():
        opened.append(1)
        raise RuntimeError("stop after the window check")

    async def main():
        async with client_with(lambda request: httpx2.Response(200, json={"data": []})) as http:
            try:
                return await service.send_hourly_reminders(factory, http, utc)
            except RuntimeError:
                return None

    result = asyncio.run(main())

    assert bool(opened) is sends
    assert result == (None if sends else 0)


def test_every_reminder_hour_has_its_own_copy_and_a_known_screen():
    topics = {"explore", "diagnose", "report", "guide", "policy", "contract"}
    hours = range(constants.REMINDER_FIRST_HOUR, constants.REMINDER_LAST_HOUR + 1)

    assert set(constants.HOURLY_REMINDERS) == set(hours)
    for title, body, topic in constants.HOURLY_REMINDERS.values():
        assert topic in topics
        assert 0 < len(title) <= 24 and 0 < len(body) <= 60
    # 같은 문구가 이어서 오지 않게 한다
    texts = [(title, body) for title, body, _ in constants.HOURLY_REMINDERS.values()]
    assert len(set(texts)) == len(texts)
