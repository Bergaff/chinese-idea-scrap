# Добавление нового адаптера источника

Адаптеры лежат в `src/pipeline/adapters/index.ts` и регистрируются в массиве `ADAPTERS`. Каждый адаптер умеет превращать источник (URL, API-эндпоинт) в список сырых записей (`CollectItem`), которые дальше идут в общий конвейер: дедуп → извлечение → перевод → анализ.

## Интерфейс

```ts
export interface AdapterFetchResult {
  items: CollectItem[];
  errors: string[];   // накопленные ошибки; не бросайте исключение на первой
}

export interface SourceAdapter {
  name: string;               // уникальное имя, оно же adapter_name в таблице sources
  sourceTypes: string[];      // допустимые значения sources.source_type
  fetch(base: string, opts?: { githubToken?: string }): Promise<AdapterFetchResult>;
}

export interface CollectItem {
  url: string;                // ссылка на запись (обязательна)
  title: string;              // заголовок (оригинал)
  author?: string;
  published_at?: string | null;
  raw_text: string;           // основной текст (уже без HTML-тегов)
  raw_html?: string;          // сырой HTML — уйдёт в R2 и в извлечение фрагментов
  metadata?: Record<string, unknown>;
}
```

## Пошагово

1. **Проверьте условия использования источника** (раздел 4.2 ТЗ): наличие публичного API, лимиты частоты, необходимость авторизации. Если автоматический сбор запрещён или нестабилен — не пишите адаптер: используйте ручной ввод URL (`/admin/url`) или RSS.
2. **Реализуйте `fetch`** в `src/pipeline/adapters/index.ts`:
   - загружайте страницу через `fetchSafe` (SSRF-проверка, таймаут 15 с, лимит 2 МБ) — не используйте `fetch` напрямую;
   - обрабатывайте ошибки по одному элементу: плохая запись не должна ронять весь источник — складывайте тексты в `errors`, а успешные — в `items`;
   - не обходите CAPTCHA, авторизацию и paywall;
   - соблюдайте лимиты частоты: один вызов `fetch` = один проход, не устраивайте внутренних циклов с запросами.
3. **Зарегистрируйте адаптер**: добавьте его в массив `ADAPTERS` (внизу файла) — иначе `getAdapter(name)` его не найдёт.
4. **Добавьте источник в базу** через панель `/sources` или SQL:
   ```sql
   INSERT INTO sources (name, source_type, base_url, adapter_name, status, crawl_frequency)
   VALUES ('Название', 'my_type', 'https://example.com/', 'my_adapter', 'active', 'daily');
   ```
   `adapter_name` должен совпадать с `name` адаптера; `source_type` — из его `sourceTypes`.
5. **Проверьте**:
   ```bash
   npm run typecheck && npm test
   npm run dev   # затем в панели: /sources → «Собрать» у нового источника
   curl -s http://127.0.0.1:8787/jobs   # collect_source completed, новые raw_items
   ```

## Готовые адаптеры (MVP)

| name | source_types | Что делает |
|---|---|---|
| `rss` | `rss`, `atom` | RSS/Atom-ленты через `fast-xml-parser` |
| `sitemap` | `sitemap` | sitemap.xml → URL-адреса |
| `github_search` | `github_search` | GitHub Search API (опциональный `GITHUB_TOKEN`) |
| `html_list` | `html_list` | Страницы-списки: ссылки из разрешённого HTML |
| `hn_search` | `hn_search` | Hacker News через публичный API Algolia: обсуждения китайских продуктов (сигнал спроса) |
| `manual` | `manual` | Ручной ввод URL (создаётся автоматически при добавлении через `/admin/url`) |

Полный список подключённых источников и их статусы — [SOURCES.md](SOURCES.md).

## Правила, которые нельзя нарушать

- **Только публичные данные.** Закрытые платформы (Xiaohongshu, WeChat, Taobao и т.п., раздел 4.2) — отдельный этап и отдельная проверка условий использования.
- **Оригинал сохраняется всегда**: `title` и `raw_text` на языке источника; перевод делает конвейер позже.
- **Дедуп и нормализация** уже в общем конвейере (`canonical_url`, `content_hash`) — не дублируйте их в адаптере.
- **Ошибки — в журнал**: тексты из `errors` попадают в `error_log` и видны на `/jobs`; падение одного источника не останавливает остальные (см. `runQueueBatch`).
