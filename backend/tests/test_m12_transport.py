from datetime import UTC, datetime, timedelta

import pytest

from app.recommendations import telegram
from app.recommendations.delivery import quiet_end


@pytest.mark.parametrize(
    ("code", "payload", "expected"),
    [
        (200, b'{"ok":true,"result":{"message_id":77}}', ("sent", None, 77)),
        (429, b'{"ok":false,"parameters":{"retry_after":120}}', ("retry", "rate_limit", 120)),
        (403, b'{"ok":false}', ("blocked", "unavailable", None)),
        (
            400,
            b'{"ok":false,"description":"Bad Request: chat not found"}',
            ("blocked", "unavailable", None),
        ),
        (503, b'{"ok":false}', ("retry", "upstream", None)),
        (200, b"incomplete", ("uncertain", "unknown_outcome", None)),
    ],
)
def test_telegram_classification(monkeypatch, code, payload, expected):
    import json
    from unittest.mock import Mock

    transport = Mock()
    transport.getresponse.return_value.status = code
    transport.getresponse.return_value.read.return_value = payload
    monkeypatch.setenv("BOT_TOKEN", "test-only")
    monkeypatch.setenv("MINI_APP_URL", "https://mini.example")
    monkeypatch.setattr(telegram.http.client, "HTTPSConnection", lambda host, timeout: transport)
    assert telegram.send(101, None, "Проверка") == expected
    data = json.loads(transport.request.call_args.args[2])
    assert data["chat_id"] == 101
    url = data["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"]
    assert url == "https://mini.example/notifications"


def test_safe_connection_failure_and_unknown_write(monkeypatch):
    from unittest.mock import Mock

    monkeypatch.setenv("BOT_TOKEN", "test-only")
    monkeypatch.setenv("MINI_APP_URL", "https://mini.example")
    transport = Mock()
    monkeypatch.setattr(telegram.http.client, "HTTPSConnection", lambda host, timeout: transport)
    transport.connect.side_effect = OSError()
    assert telegram.send(101, None, "Проверка") == ("retry", "connection", None)
    transport.request.assert_not_called()
    transport.connect.side_effect = None
    transport.request.side_effect = TimeoutError()
    assert telegram.send(101, None, "Проверка") == ("uncertain", "unknown_outcome", None)


def test_quiet_hours_across_clock_change():
    pref = {"timezone": "Europe/Berlin", "quiet_from": 22, "quiet_to": 8}
    evening = datetime(2026, 10, 24, 20, tzinfo=UTC)
    assert quiet_end(pref, evening) == evening + timedelta(hours=11)
