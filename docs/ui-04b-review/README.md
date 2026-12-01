# внятно · UI-04B · Экранные карточки

[Скачать интерактивный HTML](https://github.com/branch-danya-dev/vnyatno_search/raw/refs/heads/review/ui04-screens/docs/ui-04b-review/screen-cards.html) · [Скачать локальную версию с SQLite](https://github.com/branch-danya-dev/vnyatno_search/raw/refs/heads/review/ui04-screens/docs/ui-04b-review/screen-cards-review.zip) · [Запись свайпов](https://github.com/branch-danya-dev/vnyatno_search/raw/refs/heads/review/ui04-screens/docs/ui-04b-review/screen-cards-swipe.webm)

Откройте скачанный HTML в браузере. В ленте перелистните вакансию до проекта, нажмите закладку, откройте проект стрелкой и вернитесь назад. В разделе «Портфолио» перелистните три кейса. Переключитесь в режим «Ищу специалистов», чтобы увидеть резюме. Темы переключаются кнопкой с солнцем или луной. Для мыши доступны колесо и стрелки, для клавиатуры — стрелки и Page Up / Page Down в области каталога.

HTML содержит опубликованные тестовые примеры. Для проверки постраничных запросов, сохранения закладок и повторной проверки доступности распакуйте ZIP и выполните `python serve.py --open` (в macOS или Linux — `python3 serve.py --open`). Требуется Python 3.9+. Адрес по умолчанию — http://127.0.0.1:4289/.

| Композиция | Светлая тема | Тёмная тема |
| --- | --- | --- |
| Вакансия | [390 × 844](light-job.png) | [390 × 844](dark-job.png) |
| Проект | [390 × 844](light-project.png) | [390 × 844](dark-project.png) |
| Резюме | [390 × 844](light-resume.png) | [390 × 844](dark-resume.png) |
| Визуальная работа | [390 × 844](light-visual.png) | [390 × 844](dark-visual.png) |
| Аналитический кейс | [390 × 844](light-analytic.png) | [390 × 844](dark-analytic.png) |
| Текстовый кейс | [390 × 844](light-text.png) | [390 × 844](dark-text.png) |

[Обзор в светлой теме](light-overview.png) · [Обзор в тёмной теме](dark-overview.png) · [60 замеров](measurements.json) · [PR #29](https://github.com/branch-danya-dev/vnyatno_search/pull/29)

Материалы получены в Chromium. Проверка жестов в нативном клиенте Telegram остаётся отдельной. Подключение рабочих каталогов относится к этапу B после визуального согласования.
