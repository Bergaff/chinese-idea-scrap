# HTTP API панели

Базовый путь — корень Worker. Все страницы и формы отвечают HTML; операции — POST с `application/x-www-form-urlencoded` и redirect (302). Экспорт-эндпоинты отдают данные напрямую.

## Авторизация

- Если задан `ADMIN_PASSWORD`, все маршруты, кроме `GET|POST /login` и `/static/*`, требуют валидную cookie-сессию `ci_session` (HMAC-SHA256, TTL 12 ч). Иначе — redirect на `/login`.
- Если `ADMIN_PASSWORD` не задан, панель открыта (режим разработки) — на страницах показывается предупреждающий баннер.
- `POST /login` (поля `password`) → Set-Cookie; `GET /logout` — выход.

## Страницы (GET)

| Маршрут | Описание |
|---|---|
| `/` | Дашборд: KPI, новые/лучшие продукты, идеи для проектов, очередь, ошибки источников, кнопки запуска сбора |
| `/products` | Список продуктов. Query: `category`, `lang`, `source`, `from`, `to`, `min_overall`, `min_demand`, `min_adaptation`, `has_price`, `open_source`, `has_reviews`, `project`, `favorite`, `sort` (`overall` \| `demand` \| `adaptation` \| `fresh` \| `sources`), `q` |
| `/products/:id` | Карточка продукта (все обязательные блоки раздела 9.3 ТЗ) |
| `/products/:id/export.md` | Markdown-экспорт одной карточки |
| `/projects` | Проекты пользователя + форма добавления |
| `/sources` | Источники: статусы, ошибки, формы добавления/паузы |
| `/insights` | Инфографика: пузырьковая диаграмма «спрос — сложность адаптации», категории, динамика; экспорт SVG/PNG на клиенте |
| `/reports` | Список еженедельных и ежемесячных отчётов + предпросмотр последнего недельного |
| `/reports/:id` | HTML-отчёт (недельный) |
| `/reports/:id/download` | Скачивание HTML (Content-Disposition) |
| `/reports/:id/markdown` | Скачивание отчёта в Markdown |
| `/reports/:id/json` | `{period_start, period_end, stats}` — данные отчёта |
| `/monthly/:id` | HTML ежемесячного отчёта (динамика категорий) |
| `/monthly/:id/download` | Скачивание HTML |
| `/monthly/:id/markdown` | Скачивание в Markdown |
| `/monthly/:id/json` | Данные отчёта (stats) в JSON |
| `/jobs` | Очередь задач (pending/running/completed/retry/failed) + журнал ошибок |
| `/admin/url` | Форма ручного добавления URL |

## Операции (POST)

Все операции отвечают `302` на реферер-страницу (кроме `/admin/url` — рендерит ту же форму с баннером результата).

| Маршрут | Поля | Действие |
|---|---|---|
| `/products/:id/action` | `action`: `confirm` \| `reject` \| `favorite` \| `unfavorite` | Статус/избранное карточки |
| `/products/:id/edit` | `category`, `confidence`, `problem`, `solution` … | Правка полей карточки |
| `/translations/:id/edit` | `literal_translation`, `normalized_meaning` | Исправление перевода фрагмента |
| `/matches/:id/review` | `decision`: `accepted` \| `rejected` | Ревью рекомендации «продукт → проект» |
| `/projects` | `name`, `description`, `target_users`, `existing_features`, `technical_stack`, `current_stage`, `monetization_model`, `constraints` | Добавить проект |
| `/projects/:id/delete` | — | Удалить проект |
| `/sources` | `name`, `source_type`, `base_url`, `adapter_name`, `crawl_frequency` | Добавить источник |
| `/sources/:id/status` | `status`: `active` \| `paused` | Включить/выключить источник (история сохраняется) |
| `/admin/url` | `url`, опц. `title`, `text` | Ручной URL: SSRF-проверка → загрузка → `raw_items` → очередь `process_item` |
| `/admin/collect` | — | Поставить `collect_source` для всех активных источников |
| `/admin/queue/run` | — | Синхронно выполнить батч задач (изоляция ошибок, retry) |
| `/admin/rescore` | — | Пересчитать все оценки (`rescore_all`) |
| `/admin/rematch` | — | Повторить сопоставление со всеми проектами (`rematch_all`) |
| `/admin/report` | — | Сгенерировать еженедельный отчёт (`weekly_report`) |
| `/admin/monthly-report` | — | Сгенерировать ежемесячный отчёт (`monthly_report`, cron `0 4 1 * *`) |
| `/admin/llm-prices` | `input1m`, `cacheHit1m`, `output1m` (USD за 1M токенов) | Обновить цены LLM для учёта расходов (settings) |
| `/admin/retry-failed` | — | Вернуть failed-задачи в `retry` |

## Экспорт (GET)

| Маршрут | Формат |
|---|---|
| `/export/products.json` | JSON-карточки всех продуктов (features, pricing, scores, evidence, matches) |
| `/export/products.csv` | CSV (UTF-8 BOM, CRLF) — таблица для Excel |
| `/export/products.md` | Markdown — карточки списком |
| `/export/projects.csv` | CSV проектов пользователя |

## Cron

- `POST /cdn-cgi/local/scheduled` — локальный триггер cron-расписания (см. раздел «Расписание» в README).

## Схемы данных

- Ответы LLM (перевод/анализ) — [LLM-SCHEMAS.md](LLM-SCHEMAS.md).
- Поля сырого объекта — раздел 4.3 ТЗ; таблицы — `migrations/0001_init.sql`.
