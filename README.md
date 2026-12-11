# Разведка китайских микропроектов (chinese-idea-scrap)

Система автоматизированной продуктовой разведки: собирает сигналы о китайских микросервисах, SaaS, AI-инструментах, расширениях, мобильных приложениях и open-source-проектах, удаляет дубли, сохраняет китайский оригинал, переводит значимые фрагменты, извлекает функции/цены/аудиторию, оценивает спрос и лёгкость адаптации, сопоставляет находки с вашими проектами и показывает результаты в виде карточек, графиков и еженедельного HTML-дайджеста.

**Стек:** Cloudflare Workers (Hono) + D1 (SQLite) + R2 + Cron Triggers + SVG-графики на сервере. Интерфейс — русский, источники — китайские (оригинал сохраняется всегда).

> Система обнаруживает продуктовые сигналы и идеи для самостоятельной или лицензированной реализации. Она **не** копирует код, дизайн, тексты, изображения и товарные знаки. Подробные ограничения — в [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Быстрый старт (локально)

Требования: Node.js 20+, npm.

```bash
npm install                 # зависимости (wrangler, typescript, vitest)
npm run db:migrate          # применить миграции к локальной D1
npm run db:seed             # сгенерировать и загрузить тестовые данные (45 продуктов)
npm run dev                 # http://0.0.0.0:8787
```

Если wrangler не авторизован (offline/CI) и `dev` падает на remote-прокси биндинга AI, запустите в локальном режиме без remote-биндингов:

```bash
npm run dev -- --local      # LLM при этом используйте через openai_compatible или none
```

Если нужно начать с чистой базы:

```bash
npm run db:reset            # drop → migrate → seed
```

### Переменные окружения

Локально — файл `.dev.vars` (см. [.dev.vars.example](.dev.vars.example)); в проде — `wrangler secret put <ИМЯ>`. Также см. [.env.example](.env.example) для окружения вне Workers.

| Переменная | Назначение |
|---|---|
| `ADMIN_PASSWORD` | Пароль панели. Не задан — панель открыта (только разработка!). |
| `AUTH_SECRET` | Секрет подписи cookie-сессий (HMAC-SHA256). |
| `LLM_PROVIDER` | `openai_compatible` (DeepSeek, дефолт) \| `workers_ai` \| `none` |
| `LLM_MODEL` | Модель: `deepseek-chat` (дефолт) и т.п. |
| `LLM_BASE_URL`, `LLM_API_KEY` | URL и ключ API — для `openai_compatible` (DeepSeek: `https://api.deepseek.com`). |
| `GITHUB_TOKEN` | Опционально: повышает лимиты GitHub Search API. |

Без LLM (`none` или недоступный API) система работает: карточки создаются эвристически и помечаются `manual_review` для ручной проверки.

### Проверка

```bash
npm run typecheck           # tsc --noEmit
npm test                    # vitest: дедуп, скоринг, обработка ошибок (66 тестов)
node scripts/validate-seed.mjs   # сверка колонок/значений в db/seed.sql
```

## Основные разделы панели

| Путь | Содержимое |
|---|---|
| `/` | Дашборд: KPI, новые продукты, топ-идеи, состояние очереди и источников |
| `/products` | Список с фильтрами и сортировкой |
| `/products/:id` | Карточка: оригинал, перевод, оценки, evidence, совпадения, источники |
| `/insights` | Инфографика: пузырьковая диаграмма и др., экспорт SVG/PNG |
| `/projects` | Проекты пользователя и добавление новых |
| `/sources` | Источники: добавление, пауза, ошибки |
| `/reports` | Еженедельные дайджесты (просмотр/скачивание) |
| `/jobs` | Очередь задач и журнал ошибок |
| `/admin/url` | Ручное добавление URL |
| `/export/products.json` `/export/products.csv` `/export/products.md` | Экспорт данных |

Полный список HTTP-маршрутов — в [docs/API.md](docs/API.md).

## Команды npm

| Команда | Что делает |
|---|---|
| `npm run dev` | Локальный dev-сервер (`wrangler dev`, 0.0.0.0:8787) |
| `npm run deploy` | Деплой в Cloudflare (`wrangler deploy`) |
| `npm run typecheck` | Проверка типов |
| `npm test` | Тесты |
| `npm run db:migrate` | Применить миграции к локальной D1 |
| `npm run db:seed` | Сгенерировать + загрузить тестовые данные |
| `npm run db:reset` | Сброс базы и пересоздание с тестовыми данными |
| `npm run gen:seed` | Только перегенерировать `db/seed.sql` |

## Расписание (Cron Triggers)

- `0 3 * * *` — ежедневный сбор: сбор источников → дедуп → очередь перевода/анализа.
- `0 4 * * 1` — еженедельно: пересчёт оценок, сопоставление с проектами, генерация дайджеста.
- `0 4 1 * *` — ежемесячно: отчёт по динамике категорий (скользящие 30 дней против предыдущих 30).
- `*/10 * * * *` — отработка очереди: до 200 задач каждые 10 минут (перевод/анализ идут сами, без ручных кликов).

Кнопка **«⏸ Приостановить приём новых идей»** на странице «Источники» глобально останавливает ночной сбор (новые записи не поступают); обработка уже собранного и долечка продолжаются. Повторное нажатие возобновляет сбор.

Локальный запуск cron вручную: `curl -X POST http://127.0.0.1:8787/cdn-cgi/local/scheduled`.

## Деплой на Cloudflare

```bash
wrangler d1 create chinese-idea-scrap        # database_id → wrangler.jsonc
wrangler r2 bucket create chinese-idea-scrap-raw
wrangler d1 migrations apply DB --remote      # схема в продакшене
wrangler secret put ADMIN_PASSWORD            # пароль панели
wrangler secret put AUTH_SECRET               # openssl rand -hex 32
wrangler secret put GITHUB_TOKEN              # опционально: лимиты GitHub API
npm run deploy
```

### Вариант только через веб-интерфейс Cloudflare (без CLI)

1. **Схема базы — ставится автоматически.** При первом обращении воркер сам накатывает DDL (`db/schema-full.sql`, все миграции, `IF NOT EXISTS`) и при пустом реестре — 26 источников (`db/sources-seed.sql`): ничего вставлять не нужно. Ручной запасной путь (если зайдёте в D1 → Console): вставить **по очереди** содержимое `db/schema-full.sql`, затем `db/sources-seed.sql` — файлы без комментариев, по ~8 КБ, копируйте **из raw-файла** (Raw на GitHub), не из README/предпросмотра — форматирование ломает SQL (в ошибке `incomplete input` виноват именно это). Демо-данные продуктов (`db/seed.sql`, ~190 КБ) в консоль, как правило, не влезают — можно не грузить, данные придут реальные.
2. **Хранилище** — **R2** → Create bucket → имя ровно `chinese-idea-scrap-raw` (как в `wrangler.jsonc`).
3. **Код воркера** — **Workers & Pages** → Create → **Import a repository** → подключить GitHub → репозиторий `Bergaff/chinese-idea-scrap`, ветка `arena/8e666aec-chinese-idea-scrap`:
   - Build command: `npm ci`, Deploy command: оставить по умолчанию (`wrangler deploy`), директория — пусто;
   - привязки (D1, R2, AI, ASSETS) и cron-расписание подтянутся из `wrangler.jsonc` автоматически;
   - дальше **каждый git push в ветку = автодеплой**, CLI больше не нужен.
   - Примечание: встроенный редактор кода в дашборде не подходит — проект на TypeScript с npm-зависимостями; GitHub-интеграция Deployments — единственный полностью-веб путь.
4. **Секреты** — **Workers & Pages → воркер → Settings → Variables and Secrets**: `ADMIN_PASSWORD`, `AUTH_SECRET`, `LLM_API_KEY` (ключ DeepSeek), опционально `GITHUB_TOKEN`. Не-секреты (`LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_MODEL`) уже в `wrangler.jsonc` и уедут с деплоем.
5. **Проверка** — открыть URL воркера (`*.workers.dev`), раздел «Задачи и журнал» → блок «Расходы LLM».

### Переменные на Cloudflare

Задаются в Dashboard: **Workers & Pages → ваш воркер → Settings → Variables and Secrets** (или `wrangler secret put <ИМЯ>`). Не-секреты уже зашиты в `wrangler.jsonc` (`vars`).

| Переменная | Тип | Значение | Обязательна |
|---|---|---|---|
| `ADMIN_PASSWORD` | secret | пароль входа в панель | **да** (иначе панель открыта всем) |
| `AUTH_SECRET` | secret | случайная строка ≥32 символов (`openssl rand -hex 32`) | **да** |
| `LLM_PROVIDER` | var (в конфиге) | `openai_compatible` (DeepSeek) | нет — уже в `wrangler.jsonc` |
| `LLM_BASE_URL` | var (в конфиге) | `https://api.deepseek.com` | нет — уже в `wrangler.jsonc` |
| `LLM_MODEL` | var (в конфиге) | `deepseek-chat` | нет — уже в `wrangler.jsonc` |
| `LLM_API_KEY` | **secret** | ключ DeepSeek (`sk-…`) — именно как Secret, не как обычная переменная | **да** для LLM |
| `GITHUB_TOKEN` | secret | `ghp_…` / fine-grained token; снимает HTTP 403 лимитов поиска | рекомендуется |

Тестовые данные в прод не загружаются: `db/seed.sql` применяется только к локальной базе (или явно через `wrangler d1 execute DB --remote --file db/seed.sql`).

### Учёт расходов LLM

Каждый вызов модели записывается в таблицу `llm_usage`: назначение (перевод/анализ), токены входа/выхода, кеш DeepSeek, задержка, статус и **стоимость в USD**. Считается как:

```
стоимость = (вход − кеш) / 1M × цена_входа + кеш / 1M × цена_кеша + выход / 1M × цена_выхода
```

- Итоги — на главной (расходы за 30 дней) и на странице **«Задачи и журнал»** (всего, за 30 дней, токены, последние запросы).
- Цены (USD за 1M токенов) правятся прямо на странице «Задачи и журнал»; дефолты `0.27 / 0.07 / 1.10` — для `deepseek-chat`, **сверяйте с прайсом провайдера**.

## Структура проекта

```
migrations/0001_init.sql   — схема D1 (14 таблиц + настройки скоринга)
src/index.tsx              — Hono-роутер + cron-обработчик
src/pipeline/              — сбор, нормализация/дедуп, извлечение, LLM, скоринг, сопоставление
src/queue/                 — очередь задач (enqueue/claim/retry) и её исполнитель
src/ui/                    — серверный JSX: layout, страницы, SVG-графики
src/report/weekly.ts       — еженедельный HTML-дайджест
src/export/exporters.ts    — JSON/CSV/Markdown
src/auth.ts                — cookie-сессии на HMAC
src/http/fetchSafe.ts      — SSRF-защита, таймауты, лимит размера
public/static/             — стили и клиентский экспорт SVG/PNG
scripts/generate-seed.mjs  — генератор тестовых данных
test/                      — vitest: дедуп, скоринг, ошибки
docs/                      — API, схемы LLM, адаптеры, ограничения, пример отчёта
```

## Документация

- [docs/API.md](docs/API.md) — HTTP API панели.
- [docs/LLM-SCHEMAS.md](docs/LLM-SCHEMAS.md) — JSON-схемы ответов LLM.
- [docs/ADAPTERS.md](docs/ADAPTERS.md) — инструкция по добавлению нового адаптера источника.
- [docs/SOURCES.md](docs/SOURCES.md) — реестр источников: площадки, сигналы спроса, цифровые продукты, статусы и ToS-заметки.
- [docs/LIMITATIONS.md](docs/LIMITATIONS.md) — ограничения, юридические правила и известные проблемы.
- [docs/example-weekly-report.html](docs/example-weekly-report.html) — пример еженедельного отчёта.
