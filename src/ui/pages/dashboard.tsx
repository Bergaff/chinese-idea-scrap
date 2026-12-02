// Главная страница (раздел 9.1 ТЗ).

import { FC } from "hono/jsx";
import { Layout, ScoreBadges } from "../layout";

export interface DashProduct {
  id: number;
  name_original: string;
  name_ru: string;
  category: string;
  overall: number;
  demand: number;
  adaptation: number;
  status: string;
}

export interface DashMatch {
  id: number;
  product: string;
  project: string;
  recommended: string;
  reason: string;
  effort: string;
  score: number;
}

export interface DashboardProps {
  counts: {
    products: number;
    newThisWeek: number;
    pendingItems: number;
    pendingJobs: number;
    failedJobs: number;
    sourceErrors: number;
    sources: number;
    activeSources: number;
    llmSpendUsd: number;
  };
  newProducts: DashProduct[];
  topProducts: DashProduct[];
  bestMatches: DashMatch[];
  categoryWeek: { label: string; value: number }[];
  llmState: string;
  authWarning?: boolean;
}

const ProductRow: FC<DashProduct> = (p) => (
  <li class="row-item">
    <a href={`/products/${p.id}`} class="row-title">
      <span class="zh">{p.name_original}</span>
      {p.name_ru && <span> — {p.name_ru}</span>}
    </a>
    <span class="muted"> · {p.category || "—"} · спрос {p.demand} · адаптация {p.adaptation}</span>
    {p.status !== "confirmed" && <span class="badge">неподтверждённая</span>}
  </li>
);

export const DashboardPage: FC<DashboardProps> = ({ counts, newProducts, topProducts, bestMatches, categoryWeek, llmState, authWarning }) => (
  <Layout title="Главная" active="dashboard" authWarning={authWarning}>
    <h1>Панель возможностей</h1>

    <div class="kpis">
      <div class="kpi"><span>продуктов всего</span><b>{counts.products}</b></div>
      <div class="kpi"><span>новых за 7 дней</span><b>{counts.newThisWeek}</b></div>
      <div class="kpi"><span>записей в обработке</span><b>{counts.pendingItems}</b></div>
      <div class="kpi"><span>задач в очереди</span><b>{counts.pendingJobs}</b></div>
      <div class="kpi"><span>неудачных задач</span><b class={counts.failedJobs > 0 ? "warn" : ""}>{counts.failedJobs}</b></div>
      <div class="kpi"><span>источники</span><b>{counts.activeSources}/{counts.sources}</b></div>
      <div class="kpi"><span>ошибки источников</span><b class={counts.sourceErrors > 0 ? "warn" : ""}>{counts.sourceErrors}</b></div>
      <div class="kpi"><span>расходы LLM за 30 дней</span><b>${counts.llmSpendUsd.toFixed(4)}</b></div>
    </div>

    <div class="toolbar card">
      <span class="muted">LLM-слой: {llmState}</span>
      <form method="post" action="/admin/collect" class="inline">
        <button type="submit" class="btn primary">▶ Запустить сбор</button>
      </form>
      <form method="post" action="/admin/queue/run" class="inline">
        <button type="submit" class="btn">⚙ Обработать очередь (батч 10)</button>
      </form>
      <form method="post" action="/admin/report" class="inline">
        <button type="submit" class="btn">📊 Сформировать отчёт</button>
      </form>
      <a class="btn" href="/admin/url">＋ Добавить URL вручную</a>
    </div>

    <div class="grid-2">
      <section class="card">
        <h2>Новые продукты</h2>
        <ul class="rows">{newProducts.length ? newProducts.map((p) => <ProductRow {...p} />) : <li class="muted">пока нет продуктов</li>}</ul>
      </section>
      <section class="card">
        <h2>Лучшие по итоговому баллу</h2>
        <ul class="rows">{topProducts.length ? topProducts.map((p) => <ProductRow {...p} />) : <li class="muted">пока нет оценок</li>}</ul>
      </section>
    </div>

    <section class="card">
      <h2>Лучшие идеи для ваших проектов</h2>
      {bestMatches.length ? (
        <table>
          <tr><th>Проект</th><th>Продукт</th><th>Рекомендация</th><th>Основание</th><th>Оценка</th><th></th></tr>
          {bestMatches.map((m) => (
            <tr>
              <td>{m.project}</td>
              <td>{m.product}</td>
              <td>{m.recommended}</td>
              <td class="muted">{m.reason}</td>
              <td>{m.effort} · {(m.score * 100).toFixed(0)}%</td>
              <td><a href={`/products/${m.id}`}>карточка →</a></td>
            </tr>
          ))}
        </table>
      ) : (
        <p class="muted">Добавьте проекты в разделе «Проекты» — система сопоставит находки с вашими задачами.</p>
      )}
    </section>

    <section class="card">
      <h2>Категории за неделю</h2>
      {categoryWeek.length ? (
        <div class="bars">
          {categoryWeek.map((c) => (
            <div class="bar-row">
              <span class="bar-label">{c.label}</span>
              <div class="bar-track"><div class="bar-fill" style={`width:${Math.min(100, c.value * 12)}%`}></div></div>
              <span class="bar-val">{c.value}</span>
            </div>
          ))}
        </div>
      ) : (
        <p class="muted">за последние 7 дней категории не пополнялись</p>
      )}
    </section>
  </Layout>
);
