# внятно

Telegram Mini App для поиска работы, специалистов и участников проектов. В двух режимах доступен один личный профиль: имя, профессиональный заголовок, рассказ о себе, навыки и город. Сохранённый черновик виден только владельцу. Бот открывает приложение из личного чата. Первый запуск встречает экраном с белой кои. Для просмотра оболочки в браузере без Telegram используйте Vite в режиме разработки.

## Запуск через Docker Compose

Требуются Git и Docker с Compose v2, поддерживающим `up --wait`. Для приёмки M2 используйте ветку `feature/m2-telegram-auth`.

```sh
git clone --branch feature/m2-telegram-auth https://github.com/branch-danya-dev/vnyatno_search.git
cd vnyatno_search
cp .env.example .env
```

В PowerShell скопируйте настройки командой `Copy-Item .env.example .env`. До первого запуска задайте собственный `POSTGRES_PASSWORD` в `.env`. В существующей установке M0 добавьте строку в имеющийся `.env`, сохранив `BOT_TOKEN` и `MINI_APP_URL`. Затем выполните `docker compose up -d --build --wait`. Откройте [приложение](http://localhost:8080) или [health-check](http://localhost:8080/api/v1/health). Нормальный ответ API — `{"status":"ok"}`. Compose публикует один порт на loopback. Nginx отдаёт сборку и проксирует `/api/` в FastAPI.

```sh
docker compose --profile telegram config --quiet
docker compose --profile telegram down
```

## Переменные окружения

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER` | `vnyatno` | Имя базы и пользователя в локальном Compose |
| `POSTGRES_PASSWORD` | нужно задать | Пароль новой базы. Сохраните его для следующих запусков с тем же томом |
| `WEB_PORT` | `8080` | Порт frontend на локальном компьютере |
| `BOT_TOKEN` | пусто | Секрет одного и того же бота для API и процесса polling |
| `MINI_APP_URL` | пусто | Полный публичный HTTPS-адрес frontend для кнопки бота |
| `SESSION_TTL_SECONDS` | `43200` | Срок серверной сессии в секундах, допустимо 60–604800 |
| `INIT_DATA_TTL_SECONDS` | `3600` | Максимальный возраст подписанных данных в секундах, допустимо 1–86400 |

При пустом токене доступны health-check и приветственный экран, а запрос проверки Telegram с корректным телом возвращает HTTP 503. Для запуска профиля `telegram` заполните `BOT_TOKEN` и `MINI_APP_URL`. Токен хранится в локальном `.env` или в окружении серверных процессов. Переменные с префиксом `VITE_` попадают в клиентскую сборку.

## Личный профиль и хранение данных

В клиенте Telegram откройте «Ищу работу → Профиль» или «Ищу специалистов → Моё → Мой профиль». При первом входе сервер создаёт аккаунт и личный черновик. В профиле видны имя Telegram, доступные username и фото. Нажмите «Заполнить профиль», чтобы задать профессиональное имя и заголовок. Последующие входы сохраняют ваши правки. При повторном открытии в любом режиме появится сохранённая карточка. При запуске production-сборки в обычном браузере приветственный экран подсказывает, как открыть приложение через бота.

Compose запускает PostgreSQL 18 в закрытой сети и сохраняет данные в именованном томе `profile_data`. При старте backend автоматически применяет SQL-миграции в транзакции. Для повторной ручной проверки выполните `docker compose exec backend python -m app.db.migrate`. Команда `docker compose down` сохраняет том. Ключ `-v` удаляет данные. Переменные инициализации PostgreSQL действуют при создании нового тома.

## Запуск M2 на своём ПК и приёмка через Telegram

В PowerShell перейдите в существующую рабочую копию. При первом запуске заполните `BOT_TOKEN` и `POSTGRES_PASSWORD` в локальном `.env`. Для существующего тома укажите его действующий пароль. Если Docker Desktop недоступен, ниже приведён запуск с отдельным PostgreSQL.

```powershell
cd G:\bot\vnyatno_search
git fetch origin
git switch feature/m2-telegram-auth
git pull --ff-only
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
docker compose config --quiet
docker compose up -d --build --wait
Invoke-RestMethod http://127.0.0.1:8080/api/v1/health
cloudflared tunnel --url http://127.0.0.1:8080
```

Оставьте туннель открытым. Во втором PowerShell задайте в `.env` значение `MINI_APP_URL`, равное полному HTTPS-адресу из вывода cloudflared. Следующие команды рассчитаны на стандартный `WEB_PORT=8080`.

```powershell
cd G:\bot\vnyatno_search
notepad .env
docker compose --profile telegram up -d --build --wait
docker compose ps
$origin = ((Get-Content .env | Select-String '^MINI_APP_URL=').Line -replace '^MINI_APP_URL=', '').Trim().TrimEnd('/')
Invoke-RestMethod "$origin/api/v1/health"
```

На ПК и телефоне откройте личный чат с тем же ботом, отправьте `/start`, нажмите **Открыть внятно → Продолжить → Профиль**. Сверьте данные со своим Telegram. Заполните профессиональный заголовок, закройте Mini App и откройте снова на втором устройстве. Должна появиться та же карточка с сохранённым заголовком. Отсутствие фото или username допустимо. В приватном окне обычного браузера запрос `/api/v1/me` должен вернуть HTTP 401.

| Симптом | Что проверить |
| --- | --- |
| Compose требует `POSTGRES_PASSWORD` | Добавьте пароль в существующий `.env` и снова выполните `docker compose config --quiet`. |
| На ПК health работает, через HTTPS нет | Туннель должен вести на порт frontend. Обновите URL в `.env`, пересоздайте бота и запросите новую кнопку через `/start`. |
| При входе HTTP 503 | Проверьте `docker compose ps`, затем `docker compose logs --tail 40 backend`. Для `auth_unavailable` проверьте токен в окружении backend, для `account_unavailable` — БД и миграции. Перезапустите Compose после изменения окружения. |
| HTTP 401 или предложение открыть приложение в Telegram | Запустите приложение свежей кнопкой из личного чата. Сверьте бота, передаваемый обоим процессам `BOT_TOKEN` и часы ПК. |
| Загружается только интерфейс Vite | Vite проксирует `/api/` на локальный FastAPI. Для авторизации нужны запущенные backend и PostgreSQL. |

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

Для профиля без Compose понадобится отдельный PostgreSQL. Укажите в серверном окружении или локальном `.env` параметры libpq: `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`. База и пользователь должны существовать, пользователю нужны права на создание таблиц в этой базе. При заданном `PGHOST` backend применяет миграции до приёма запросов. Только для интеграционных тестов выберите отдельную тестовую базу и установите `PROFILE_TEST_DATABASE=1`; передайте её параметры в окружение pytest. Изолированную PostgreSQL для CI создаёт workflow.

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
npx --no-install playwright install chromium webkit
npm test
npm run dev
```

Vite выводит адрес dev-сервера, обычно [localhost:5173](http://localhost:5173). В dev-режиме он проксирует API на `127.0.0.1:8000`. Для установки системных библиотек Chromium и WebKit на Linux используйте `npx --no-install playwright install --with-deps chromium webkit`.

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
| `docs/` | Архитектура, границы M0–M2, визуальная приёмка и журнал реализации |
| `.github/workflows/ci.yml` | Установка из lock-файлов, линтеры, типы, сборка, тесты и запуск контейнеров |
| `docker-compose.yml`, `.env.example` | Локальная конфигурация |

[Архитектура](docs/ARCHITECTURE.md) · [Этапы M0–M2](docs/ROADMAP.md) · [Дизайн и визуальная приёмка UI-01](docs/UI_01.md) · [Экран приветствия UI-02 и видео](docs/UI_02.md) · [Журнал и результаты проверок](docs/IMPLEMENTATION_LOG.md)
