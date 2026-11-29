# внятно

Telegram Mini App для поиска работы, специалистов и участников проектов. В M0 доступны два режима и восемь пустых разделов. Бот открывает приложение из личного чата. Для просмотра оболочки в браузере токен не нужен.

## Запуск через Docker Compose

Требуются Git и Docker с Compose v2, поддерживающим `up --wait`. До слияния M0 используйте рабочую ветку.

```sh
git clone --branch feature/m0-foundation https://github.com/branch-danya-dev/vnyatno_search.git
cd vnyatno_search
cp .env.example .env
docker compose up -d --build --wait
```

В PowerShell скопируйте настройки командой `Copy-Item .env.example .env`. Откройте [приложение](http://localhost:8080) или [health-check](http://localhost:8080/api/v1/health). Нормальный ответ API — `{"status":"ok"}`. Compose публикует один порт на loopback. Nginx отдаёт сборку и проксирует `/api/` в FastAPI.

```sh
docker compose --profile telegram config --quiet
docker compose --profile telegram down
```

## Переменные окружения

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `WEB_PORT` | `8080` | Порт frontend на локальном компьютере |
| `BOT_TOKEN` | пусто | Секрет одного и того же бота для API и процесса polling |
| `MINI_APP_URL` | пусто | Полный публичный HTTPS-адрес frontend для кнопки бота |
| `INIT_DATA_TTL_SECONDS` | `3600` | Максимальный возраст подписанных данных в секундах, допустимо 1–86400 |

При пустом токене health-check и оболочка доступны, а запрос проверки Telegram с корректным телом возвращает HTTP 503. Для запуска профиля `telegram` заполните `BOT_TOKEN` и `MINI_APP_URL`. Токен хранится в локальном `.env` или в окружении серверных процессов. Переменные с префиксом `VITE_` попадают в клиентскую сборку.

## Подключение к Telegram

1. В [BotFather](https://t.me/BotFather) выполните `/newbot`, задайте имя и username. Сохраните токен в `.env`.
2. Для проверки на телефоне нужен доступный с устройства HTTPS-адрес с действующим сертификатом. Например, при установленном cloudflared запустите `cloudflared tunnel --url http://127.0.0.1:8080`. Туннель временно публикует локальную оболочку и её API. Оставьте процесс запущенным на время проверки.
3. Скопируйте выданный HTTPS-адрес в `MINI_APP_URL`, затем выполните `docker compose --profile telegram up -d --build --wait`. Compose обновит backend с тем же токеном. Для одного токена запускайте один polling-процесс.
4. В личном чате с ботом отправьте `/start` и нажмите **Открыть внятно**. В Telegram проверьте смену темы, нижние отступы и переход между режимами. При необходимости добавьте тот же URL к кнопке меню через `/setmenubutton` в BotFather. Для inline-кнопки из `/start` настройка меню необязательна.
5. По завершении остановите туннель и выполните `docker compose --profile telegram down`. При смене адреса туннеля обновите `MINI_APP_URL`, пересоздайте контейнер бота и снова отправьте `/start`.

[Telegram Mini Apps](https://core.telegram.org/bots/webapps) · [WebAppInfo](https://core.telegram.org/bots/api#webappinfo)

## Разработка и проверки без Docker

Требуются Node.js 24 LTS (от 24.12), npm, Python 3.12 и uv. Команды выполняются из корня проекта в отдельных терминалах. Сначала скопируйте `.env.example` в `.env`.

**Backend**

```sh
cd backend
uv sync --locked
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest -q
uv run --locked --env-file ../.env uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

**Frontend**

```sh
cd frontend
npm ci
npm run typecheck
npm run lint
npm run build
npx --no-install playwright install chromium
npm test
npm run dev
```

Vite выводит адрес dev-сервера, обычно [localhost:5173](http://localhost:5173). В dev-режиме он проксирует API на `127.0.0.1:8000`. Для установки системных библиотек Chromium на Linux используйте `npx --no-install playwright install --with-deps chromium`.

**Бот**

```sh
cd bot
uv sync --locked
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest -q
uv run --locked --env-file ../.env python -m vnyatno_bot
```

Для автоформатирования используйте `npm run format` во frontend и `uv run --locked ruff format .` в каждом Python-компоненте.

## Структура и стек

| Путь | Содержимое |
| --- | --- |
| `frontend/` | React, TypeScript, Vite, React Router, Biome и Playwright. В `src/` разнесены API, Telegram, навигация и UI |
| `backend/` | FastAPI, Pydantic Settings, Uvicorn. В `app/api/` находятся маршруты и ошибки, в `app/core/` — настройки и верификация |
| `bot/` | Aiogram, настройки, обработчики и polling в `vnyatno_bot/` |
| `docs/` | Архитектура, границы M0 и журнал реализации |
| `.github/workflows/ci.yml` | Установка из lock-файлов, линтеры, типы, сборка, тесты и запуск контейнеров |
| `docker-compose.yml`, `.env.example` | Локальная конфигурация |

[Архитектура](docs/ARCHITECTURE.md) · [Этап M0](docs/ROADMAP.md) · [Журнал и результаты проверок](docs/IMPLEMENTATION_LOG.md)
