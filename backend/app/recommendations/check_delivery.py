"""Send one explicitly authorized smoke message without storing recipient details."""

import argparse

from app.recommendations.telegram import send


def main():
    parser = argparse.ArgumentParser(
        description="One real Telegram delivery to an approved private test chat"
    )
    parser.add_argument("--chat", type=int, required=True)
    args = parser.parse_args()
    if args.chat <= 0:
        parser.error("Use an explicitly authorized private chat")
    state, reason, receipt = send(args.chat, None, "Проверка уведомлений «внятно» для приёмки M12.")
    if state == "sent":
        print(f"Telegram accepted sendMessage, message_id={receipt}")
        return
    print(f"Delivery status={state}, reason={reason}")
    raise SystemExit(1)


if __name__ == "__main__":
    main()
