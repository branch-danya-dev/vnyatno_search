"""Relay an isolated, generated aiogram update using the production Stars bridge."""

import json
import os
import sys

from aiogram.types import Update

from vnyatno_bot.billing import event, relay

if __name__ == "__main__":
    if os.getenv("BILLING_ENV") != "emulator":
        raise RuntimeError("Only the emulator may supply fixture updates")
    body = event(Update.model_validate(json.load(sys.stdin)))
    assert body is not None
    print(json.dumps(relay(body)))
