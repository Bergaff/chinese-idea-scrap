// Страницы: Проекты, Источники, Инфографика, Отчёты, Задачи/журнал, Вход, добавление URL.

import { FC } from "hono/jsx";
import { Layout } from "../layout";

// ---------- Проекты пользователя ----------

export interface ProjectRowView {
  id: number;
  name: string;
  description: string;
  target_users: string[];
  existing_features: string[];
  technical_stack: string;
  current_stage: string;
  monetization_model: string;
  constraints: string;
  matches_count: number;
}

export const ProjectsPage: FC<{ projects: ProjectRowView[]; authWarning?: boolean }> = ({ projects, authWarning }) => (
  <Layout title="Проекты" active="projects" authWarning={authWarning}>
    <h1>Мои проекты</h1>
    <p class="muted">Система сопоставляет найденные китайские продукты с вашими проектами и объясняет рекомендации.</p>
    <div class="grid-2">
      {projects.map((p) => (
        <section class="card">
          <h2>{p.name} <span class="badge">{p.current_stage || "этап не указан"}</span></h2>
          <p>{p.description}</p>
          <p><b>Аудитория:</b> {p.target_users.join(", ") || "—"}</p>
          <p><b>Функции:</b> {p.existing_features.join(", ") || "—"}</p>
          <p><b>Стек:</b> {p.technical_stack || "—"}</p>
          <p><b>Монетизация:</b> {p.monetization_model || "—"}</p>
          <p><b>Ограничения:</b> {p.constraints || "—"}</p>
          <p class="muted">совпадений с находками: {p.matches_count}</p>
          <form method="post" action={`/projects/${p.id}/delete`}>
            <button class="btn bad small">Удалить</button>
          </form>
        </section>
      ))}
    </div>
    <section class="card">
      <h2>Добавить проект</h2>
      <form method="post" action="/projects" class="form-grid">
        <label>Название <input name="name" required /></label>
        <label>Описание <textarea name="description" rows={3} required></textarea></label>
        <label>Целевая аудитория (через запятую) <input name="target_users" /></label>
        <label>Существующие функции (через запятую) <input name="existing_features" /></label>
        <label>Технический стек <input name="technical_stack" /></label>
        <label>Стадия
          <select name="current_stage">
            <option value="idea">идея</option>
            <option value="prototype">прототип</option>
            <option value="mvp">MVP</option>
            <option value="production">продакшн</option>
          </select>
        </label>
        <label>Монетизация <input name="monetization_model" /></label>
        <label>Ограничения (юридические, технические) <input name="constraints" /></label>
        <button class="btn primary">＋ Добавить проект</button>
      </form>
    </section>
  </Layout>
);

// ---------- Источники ----------

export interface SourceView {
  id: number;
  name: string;
  source_type: string;
  base_url: string;
  adapter_name: string;
  status: string;
  crawl_frequency: string;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error_message: string | null;
}

export const SourcesPage: FC<{ sources: SourceView[]; collectionPaused?: boolean; authWarning?: boolean }> = ({
  sources,
  collectionPaused,
  authWarning,
}) => (
  <Layout title="Источники" active="sources" authWarning={authWarning}>
    <h1>Источники данных</h1>
    <div class="toolbar card">
      <form method="post" action="/admin/collection/toggle" class="inline">
        <button class={collectionPaused ? "btn primary" : "btn"}>
          {collectionPaused ? "▶ Возобновить приём новых идей" : "⏸ Приостановить приём новых идей"}
        </button>
      </form>
      {collectionPaused ? (
        <span class="badge bad">автосбор остановлен — новые идеи не поступают</span>
      ) : (
        <span class="badge ok">автосбор идёт по расписанию</span>
      )}
    </div>
    <p class="muted">
      Пауза выше останавливает только прибытие новых идей (ночной сбор); обработка уже собранного продолжается.
      Состояние адаптера: active / paused / error / requires_auth. Ошибка одного источника не останавливает остальные.
    </p>
    <div class="card table-wrap">
      <table>
        <tr><th>Источник</th><th>Тип</th><th>Адаптер</th><th>Статус</th><th>Расписание</th><th>Успех</th><th>Ошибка</th><th>Действия</th></tr>
        {sources.map((s) => (
          <tr>
            <td><a href={s.base_url} target="_blank" rel="noopener noreferrer">{s.name}</a></td>
            <td>{s.source_type}</td>
            <td><code>{s.adapter_name}</code></td>
            <td>{s.status === "active" ? <span class="badge ok">{s.status}</span> : s.status === "error" ? <span class="badge bad">{s.status}</span> : <span class="badge">{s.status}</span>}</td>
            <td>{s.crawl_frequency}</td>
            <td class="muted">{s.last_success_at?.slice(0, 16) ?? "—"}</td>
            <td class="muted small" title={s.last_error_message ?? ""}>{s.last_error_at?.slice(0, 16) ?? "—"}{s.last_error_message ? ` · ${s.last_error_message.slice(0, 60)}…` : ""}</td>
            <td class="actions">
              <form method="post" action={`/sources/${s.id}/status`} class="inline">
                <input type="hidden" name="status" value={s.status === "paused" ? "active" : "paused"} />
                <button class="btn small">{s.status === "paused" ? "Включить" : "Пауза"}</button>
              </form>
              <form method="post" action="/admin/collect" class="inline">
                <input type="hidden" name="source_id" value={String(s.id)} />
                <button class="btn small">Собрать</button>
              </form>
            </td>
          </tr>
        ))}
      </table>
    </div>
    <section class="card">
      <h2>Добавить источник</h2>
      <form method="post" action="/sources" class="form-grid">
        <label>Название <input name="name" required placeholder="少数派 RSS" /></label>
        <label>Тип
          <select name="source_type">
            <option value="rss">RSS</option>
            <option value="atom">Atom</option>
            <option value="sitemap">Sitemap</option>
            <option value="github_search">GitHub Search</option>
            <option value="html_list">HTML-страница</option>
            <option value="manual">Ручной ввод</option>
          </select>
        </label>
        <label>URL <input name="base_url" required placeholder="https://sspai.com/feed" /></label>
        <label>Адаптер
          <select name="adapter_name">
            <option value="rss">rss</option>
            <option value="sitemap">sitemap</option>
            <option value="github_search">github_search</option>
            <option value="html_list">html_list</option>
            <option value="manual">manual</option>
          </select>
        </label>
        <label>Расписание
          <select name="crawl_frequency">
            <option value="daily">ежедневно</option>
            <option value="weekly">еженедельно</option>
            <option value="manual">вручную</option>
          </select>
        </label>
        <button class="btn primary">＋ Добавить</button>
      </form>
      <p class="muted small">Перед подключением адаптера проверяйте условия использования площадки (docs/ADAPTERS.md). Автоматический обход авторизации и CAPTCHA запрещён.</p>
    </section>
  </Layout>
);

// ---------- Инфографика ----------

export const InsightsPage: FC<{ html: { __html: string }; authWarning?: boolean }> = ({ html, authWarning }) => (
  <Layout title="Инфографика" active="insights" authWarning={authWarning}>
    <h1>Инфографика</h1>
    <p class="muted">Экспорт каждой диаграммы — кнопками под ней (SVG / PNG). Кириллица и иероглифы поддерживаются.</p>
    <div class="card chart-host" dangerouslySetInnerHTML={html} />
  </Layout>
);

// ---------- Отчёты ----------

export interface ReportRowView { id: number; period_start: string; period_end: string; created_at: string }

export const ReportsPage: FC<{ reports: ReportRowView[]; monthly?: ReportRowView[]; latestHtml?: string; authWarning?: boolean }> = ({
  reports,
  monthly = [],
  latestHtml,
  authWarning,
}) => (
  <Layout title="Отчёты" active="reports" authWarning={authWarning}>
    <h1>Отчёты</h1>

    <h2>Еженедельные</h2>
    <div class="toolbar card">
      <form method="post" action="/admin/report" class="inline">
        <button class="btn primary">📊 Сформировать отчёт сейчас</button>
      </form>
      <span class="muted">автоматически — по cron в понедельник 04:00 UTC</span>
    </div>
    <div class="card table-wrap">
      <table>
        <tr><th>Период</th><th>Создан</th><th>Действия</th></tr>
        {reports.map((r) => (
          <tr>
            <td>{r.period_start.slice(0, 10)} — {r.period_end.slice(0, 10)}</td>
            <td class="muted">{r.created_at}</td>
            <td>
              <a class="btn small" href={`/reports/${r.id}`}>открыть</a>
              <a class="btn small" href={`/reports/${r.id}/download`} download>⤓ HTML</a>
              <a class="btn small" href={`/reports/${r.id}/markdown`} download>⤓ MD</a>
            </td>
          </tr>
        ))}
        {reports.length === 0 && <tr><td colspan={3} class="muted">отчётов пока нет</td></tr>}
      </table>
    </div>

    <h2>Ежемесячные — динамика категорий</h2>
    <div class="toolbar card">
      <form method="post" action="/admin/monthly-report" class="inline">
        <button class="btn primary">📈 Сформировать месячный отчёт</button>
      </form>
      <span class="muted">автоматически — по cron 1-го числа в 04:00 UTC; сравнение скользящих 30 дней с предыдущими 30</span>
    </div>
    <div class="card table-wrap">
      <table>
        <tr><th>Период</th><th>Создан</th><th>Действия</th></tr>
        {monthly.map((r) => (
          <tr>
            <td>{r.period_start.slice(0, 10)} — {r.period_end.slice(0, 10)}</td>
            <td class="muted">{r.created_at}</td>
            <td>
              <a class="btn small" href={`/monthly/${r.id}`}>открыть</a>
              <a class="btn small" href={`/monthly/${r.id}/download`} download>⤓ HTML</a>
              <a class="btn small" href={`/monthly/${r.id}/markdown`} download>⤓ MD</a>
              <a class="btn small" href={`/monthly/${r.id}/json`} download>⤓ JSON</a>
            </td>
          </tr>
        ))}
        {monthly.length === 0 && <tr><td colspan={3} class="muted">месячных отчётов пока нет</td></tr>}
      </table>
    </div>

    {latestHtml && <div class="card report-preview" dangerouslySetInnerHTML={{ __html: latestHtml }} />}
  </Layout>
);

// ---------- Задачи и журнал ошибок ----------

export interface JobView {
  id: number; job_type: string; status: string; attempts: number; run_after: string;
  error_message: string | null; created_at: string;
}
export interface ErrorView { id: number; source: string | null; level: string; message: string; created_at: string }

export interface LlmUsageView {
  totals: { totalUsd: number; monthUsd: number; requests: number; failed: number; promptTokens: number; completionTokens: number };
  prices: { input1m: number; cacheHit1m: number; output1m: number };
  rows: { id: number; created_at: string; purpose: string; model: string; prompt_tokens: number; completion_tokens: number; cost_usd: number; latency_ms: number; ok: number }[];
  /** false → LLM недоступен (нет LLM_API_KEY / provider=none), всё обходится эвристикой. */
  configured: boolean;
}

export const JobsPage: FC<{
  jobs: JobView[];
  errors: ErrorView[];
  queueInfo: { pending: number; retry: number; running: number };
  llm?: LlmUsageView;
  authWarning?: boolean;
}> = ({ jobs, errors, queueInfo, llm, authWarning }) => (
  <Layout title="Задачи и журнал" active="jobs" authWarning={authWarning}>
    <h1>Очередь задач и журнал ошибок</h1>
    <div class="kpis">
      <div class="kpi"><span>pending</span><b>{queueInfo.pending}</b></div>
      <div class="kpi"><span>retry (ждут повторной попытки)</span><b>{queueInfo.retry}</b></div>
      <div class="kpi"><span>running</span><b>{queueInfo.running}</b></div>
      {llm && (
        <>
          <div class="kpi"><span>расходы LLM всего</span><b>${llm.totals.totalUsd.toFixed(4)}</b></div>
          <div class="kpi"><span>за 30 дней</span><b>${llm.totals.monthUsd.toFixed(4)}</b></div>
          <div class="kpi"><span>запросов / ошибок</span><b>{llm.totals.requests}/{llm.totals.failed}</b></div>
          <div class="kpi"><span>токены (вход/выход)</span><b>{llm.totals.promptTokens}/{llm.totals.completionTokens}</b></div>
        </>
      )}
    </div>
    {llm && (
      <div class="card">
        <h2>Расходы LLM</h2>
        {!llm.configured && (
          <p>
            <span class="badge bad">LLM выключен</span>{" "}
            Нет секрета <code>LLM_API_KEY</code> (или <code>LLM_PROVIDER=none</code>): записи обходятся без перевода и
            анализа, карточки эвристические. Задайте ключ DeepSeek в Settings → Variables and Secrets, затем нажмите
            «Переобработать записи без LLM».
          </p>
        )}
        <p class="muted small">
          Каждый вызов модели записывается с токенами и стоимостью. Цены — USD за 1 млн токенов; сверяйте с прайсом провайдера.
        </p>
        <form method="post" action="/admin/llm-prices" class="form-grid">
          <label>Вход, $/1M <input type="number" name="input1m" step="0.01" min="0" value={llm.prices.input1m} /></label>
          <label>Вход из кеша, $/1M <input type="number" name="cacheHit1m" step="0.01" min="0" value={llm.prices.cacheHit1m} /></label>
          <label>Выход, $/1M <input type="number" name="output1m" step="0.01" min="0" value={llm.prices.output1m} /></label>
          <button class="btn">Сохранить цены</button>
        </form>
        <div class="table-wrap">
          <table>
            <tr><th>Время</th><th>Назначение</th><th>Модель</th><th>Вход</th><th>Выход</th><th>$</th><th>Задержка</th><th></th></tr>
            {llm.rows.map((r) => (
              <tr key={r.id}>
                <td class="muted">{r.created_at}</td>
                <td>{r.purpose || "—"}</td>
                <td class="small">{r.model}</td>
                <td>{r.prompt_tokens}</td>
                <td>{r.completion_tokens}</td>
                <td><b>{r.cost_usd.toFixed(6)}</b></td>
                <td class="muted">{r.latency_ms} мс</td>
                <td>{r.ok ? <span class="badge ok">ok</span> : <span class="badge bad">ошибка</span>}</td>
              </tr>
            ))}
            {llm.rows.length === 0 && <tr><td colspan={8} class="muted">запросов ещё не было</td></tr>}
          </table>
        </div>
      </div>
    )}
    <div class="toolbar card">
      <form method="post" action="/admin/queue/run" class="inline">
        <button class="btn primary">⚙ Обработать очередь (до 200 задач)</button>
      </form>
      <form method="post" action="/admin/rescore" class="inline">
        <button class="btn">Пересчитать оценки</button>
      </form>
      <form method="post" action="/admin/rematch" class="inline">
        <button class="btn">Обновить сопоставления</button>
      </form>
      <form method="post" action="/admin/reprocess-no-llm" class="inline">
        <button class="btn">🔁 Переобработать записи без LLM</button>
      </form>
    </div>
    <div class="card table-wrap">
      <h2>Задачи</h2>
      <table>
        <tr><th>#</th><th>Тип</th><th>Статус</th><th>Попытки</th><th>run_after</th><th>Ошибка</th><th>Создана</th></tr>
        {jobs.map((j) => (
          <tr>
            <td>{j.id}</td>
            <td><code>{j.job_type}</code></td>
            <td>{j.status === "completed" ? <span class="badge ok">{j.status}</span> : j.status === "failed" ? <span class="badge bad">{j.status}</span> : j.status === "running" ? <span class="badge">{j.status}</span> : <span class="badge new">{j.status}</span>}</td>
            <td>{j.attempts}</td>
            <td class="muted">{j.run_after}</td>
            <td class="muted small">{j.error_message?.slice(0, 100) ?? "—"}</td>
            <td class="muted">{j.created_at}</td>
          </tr>
        ))}
        {jobs.length === 0 && <tr><td colspan={7} class="muted">очередь пуста</td></tr>}
      </table>
    </div>
    <div class="card">
      <h2>Журнал ошибок</h2>
      <table>
        <tr><th>Время</th><th>Источник</th><th>Уровень</th><th>Сообщение</th></tr>
        {errors.map((e) => (
          <tr>
            <td class="muted">{e.created_at}</td>
            <td>{e.source ?? "—"}</td>
            <td>{e.level === "error" ? <span class="badge bad">{e.level}</span> : <span class="badge">{e.level}</span>}</td>
            <td class="small">{e.message.slice(0, 300)}</td>
          </tr>
        ))}
        {errors.length === 0 && <tr><td colspan={4} class="muted">записей нет</td></tr>}
      </table>
    </div>
  </Layout>
);

// ---------- Вход и добавление URL ----------

export const LoginPage: FC<{ error?: string; hint?: string }> = ({ error, hint }) => (
  <Layout title="Вход" active="login">
    <section class="card narrow">
      <h1>Вход в панель</h1>
      {error && <p class="banner bad-banner">{error}</p>}
      <form method="post" action="/login" class="form-grid">
        <label>Пароль <input type="password" name="password" required /></label>
        <button class="btn primary">Войти</button>
      </form>
      {hint && <p class="muted small">{hint}</p>}
    </section>
  </Layout>
);

export const AddUrlPage: FC<{ error?: string; success?: string; authWarning?: boolean }> = ({ error, success, authWarning }) => (
  <Layout title="Добавить URL" active="products" authWarning={authWarning}>
    <section class="card">
      <h1>Ручное добавление URL</h1>
      {error && <p class="banner bad-banner">{error}</p>}
      {success && <p class="banner ok-banner">{success}</p>}
      <form method="post" action="/admin/url" class="form-grid">
        <label>URL страницы продукта / статьи <input name="url" type="url" required placeholder="https://github.com/…" /></label>
        <label>Название (если не загрузится автоматически) <input name="title" /></label>
        <label>Текст страницы (можно вставить вручную, если источник недоступен) <textarea name="text" rows={6}></textarea></label>
        <button class="btn primary">＋ Добавить и обработать</button>
      </form>
      <p class="muted small">Загрузка выполняется с проверкой URL, таймаутом и лимитом размера. Обход авторизации/CAPTCHA не выполняется — для закрытых страниц вставьте текст вручную.</p>
    </section>
  </Layout>
);
