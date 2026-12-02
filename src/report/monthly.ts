// Ежемесячный отчёт по динамике категорий (концепция: «раз в месяц — отчёт по изменениям»).
// Период — скользящие 30 дней, сравнение с предыдущими 30 днями. HTML автономен, как и недельный.

import type { Env } from "../types";
import { barChart, lineChart } from "../ui/charts";

export interface CategoryDelta {
  label: string;
  current: number;
  previous: number;
  delta: number;
}

export interface MonthlyStats {
  found: number;
  afterDedup: number;
  analyzed: number;
  newProducts: number;
  prevNewProducts: number;
  categoryDynamics: CategoryDelta[];
  repeatedFeatures: { label: string; value: number }[];
  multiSource: { id: number; name: string; sources: number }[];
  quickWins: { id: number; name: string; overall: number; adaptation: number }[];
  projectWork: { project: string; product: string; recommendation: string; reason: string; effort: string }[];
  weeklyDynamics: { label: string; value: number }[];
}

/** Слияние счётчиков двух периодов: текущий, прошлый, дельта. Чистая функция (тестируется). */
export function mergeCategoryDynamics(
  current: { label: string; value: number }[],
  previous: { label: string; value: number }[]
): CategoryDelta[] {
  const map = new Map<string, CategoryDelta>();
  for (const r of current) map.set(r.label, { label: r.label, current: r.value, previous: 0, delta: r.value });
  for (const r of previous) {
    const row = map.get(r.label);
    if (row) {
      row.previous = r.value;
      row.delta = row.current - r.value;
    } else {
      map.set(r.label, { label: r.label, current: 0, previous: r.value, delta: -r.value });
    }
  }
  return [...map.values()].sort((a, b) => b.current - a.current || b.delta - a.delta);
}

const fmt = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

export async function generateMonthlyReport(env: Env): Promise<{ id: number; stats: MonthlyStats }> {
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 86400_000);
  const periodStart = fmt(start);
  const periodEnd = fmt(end);
  const stats = await gatherMonthlyStats(env, periodStart, periodEnd);
  const html = renderMonthlyReport(stats, periodStart, periodEnd);
  const res = await env.DB.prepare("INSERT INTO monthly_reports (period_start, period_end, html, stats_json) VALUES (?,?,?,?)")
    .bind(periodStart, periodEnd, html, JSON.stringify(stats))
    .run();
  return { id: res.meta.last_row_id as number, stats };
}

export async function gatherMonthlyStats(env: Env, periodStart: string, periodEnd: string): Promise<MonthlyStats> {
  const q = async (sql: string, ...bind: unknown[]) => (await env.DB.prepare(sql).bind(...bind).all<Record<string, unknown>>()).results ?? [];
  const one = async (sql: string, ...bind: unknown[]) => (await env.DB.prepare(sql).bind(...bind).first<{ c: number }>())?.c ?? 0;

  const prevStart = fmt(new Date(new Date(periodStart.replace(" ", "T") + "Z").getTime() - 30 * 86400_000));

  const found = await one("SELECT COUNT(*) c FROM raw_items WHERE collected_at BETWEEN ? AND ?", periodStart, periodEnd);
  const afterDedup = await one("SELECT COUNT(*) c FROM raw_items WHERE collected_at BETWEEN ? AND ? AND is_duplicate=0", periodStart, periodEnd);
  const analyzed = await one(
    "SELECT COUNT(*) c FROM raw_items WHERE collected_at BETWEEN ? AND ? AND processing_status IN ('completed','manual_review') AND is_duplicate=0",
    periodStart,
    periodEnd
  );
  const newProducts = await one("SELECT COUNT(*) c FROM products WHERE created_at BETWEEN ? AND ?", periodStart, periodEnd);
  const prevNewProducts = await one("SELECT COUNT(*) c FROM products WHERE created_at BETWEEN ? AND ?", prevStart, periodStart);

  const curCats = (await q(
    "SELECT category label, COUNT(*) value FROM products WHERE category != '' AND created_at BETWEEN ? AND ? GROUP BY category",
    periodStart,
    periodEnd
  )).map((r) => ({ label: String(r.label), value: Number(r.value) }));
  const prevCats = (await q(
    "SELECT category label, COUNT(*) value FROM products WHERE category != '' AND created_at BETWEEN ? AND ? GROUP BY category",
    prevStart,
    periodStart
  )).map((r) => ({ label: String(r.label), value: Number(r.value) }));
  const categoryDynamics = mergeCategoryDynamics(curCats, prevCats);

  const repeatedFeatures = (await q(
    `SELECT pf.feature_ru label, COUNT(*) value FROM product_features pf
     JOIN products p ON p.id = pf.product_id
     WHERE pf.feature_ru != '' AND pf.feature_type='core' AND p.created_at BETWEEN ? AND ?
     GROUP BY pf.feature_ru HAVING COUNT(*) > 1 ORDER BY value DESC LIMIT 10`,
    periodStart,
    periodEnd
  )).map((r) => ({ label: String(r.label), value: Number(r.value) }));

  const multiSource = (await q(
    `SELECT p.id, p.name_ru, p.name_original, COUNT(ps.raw_item_id) sources
     FROM products p JOIN product_sources ps ON ps.product_id = p.id
     WHERE p.created_at BETWEEN ? AND ?
     GROUP BY p.id HAVING COUNT(ps.raw_item_id) >= 2 ORDER BY sources DESC LIMIT 10`,
    periodStart,
    periodEnd
  )).map((r) => ({ id: Number(r.id), name: String(r.name_ru || r.name_original || ""), sources: Number(r.sources) }));

  const quickWins = (await q(
    `SELECT p.id, p.name_ru, p.name_original, s.overall_score, s.adaptation_score
     FROM products p JOIN scores s ON s.product_id = p.id
     WHERE p.created_at BETWEEN ? AND ? AND p.status != 'rejected' AND s.adaptation_score >= 4
     ORDER BY s.overall_score DESC LIMIT 10`,
    periodStart,
    periodEnd
  )).map((r) => ({
    id: Number(r.id),
    name: String(r.name_ru || r.name_original || ""),
    overall: Number(r.overall_score),
    adaptation: Number(r.adaptation_score),
  }));

  const projectWork = (await q(
    `SELECT up.name project, p.name_ru product, m.recommended_feature, m.reason, m.estimated_effort
     FROM matches m JOIN user_projects up ON up.id = m.user_project_id JOIN products p ON p.id = m.product_id
     WHERE m.review_status != 'rejected' AND m.match_type = 'feature_add'
     ORDER BY m.match_score DESC LIMIT 10`
  )).map((r) => ({
    project: String(r.project ?? ""),
    product: String(r.product ?? ""),
    recommendation: String(r.recommended_feature ?? ""),
    reason: String(r.reason ?? ""),
    effort: String(r.estimated_effort ?? ""),
  }));

  const weeklyDynamics = (await q(
    `SELECT substr(collected_at, 1, 10) label, COUNT(*) value FROM raw_items
     WHERE collected_at BETWEEN ? AND ? AND is_duplicate = 0
     GROUP BY label ORDER BY label`,
    periodStart,
    periodEnd
  )).map((r) => ({ label: String(r.label).slice(5), value: Number(r.value) }));

  return {
    found,
    afterDedup,
    analyzed,
    newProducts,
    prevNewProducts,
    categoryDynamics,
    repeatedFeatures,
    multiSource,
    quickWins,
    projectWork,
    weeklyDynamics,
  };
}

export function renderMonthlyReport(s: MonthlyStats, periodStart: string, periodEnd: string): string {
  const dateLabel = new Date().toISOString().slice(0, 10);
  const meta = { title: "Ежемесячный отчёт", dataUrl: "/export/products.json", dateLabel };
  const growth = s.categoryDynamics.filter((c) => c.delta > 0);
  const catBars = s.categoryDynamics.slice(0, 8).map((c) => ({ label: c.label, value: c.current }));
  const charts = {
    categories: barChart(catBars.length ? catBars : [{ label: "нет данных", value: 0 }], meta, "chart-mcat", "#4f8ef7"),
    features: barChart(s.repeatedFeatures.length ? s.repeatedFeatures : [{ label: "нет данных", value: 0 }], meta, "chart-mfeat", "#3bb273"),
    weekly: lineChart(s.weeklyDynamics.length > 1 ? s.weeklyDynamics : [{ label: "—", value: 0 }, { label: "—", value: 0 }], meta),
  };
  const deltaStr = (d: number) => (d > 0 ? `<span style="color:#3bb273">↑ +${d}</span>` : d < 0 ? `<span style="color:#f76e5c">↓ ${d}</span>` : "—");

  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ежемесячный отчёт ${escapeHtml(periodStart.slice(0, 10))} — ${escapeHtml(periodEnd.slice(0, 10))}</title>
<style>
body{font-family:system-ui,-apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;margin:0;background:#f4f6fa;color:#1a1a2e}
.wrap{max-width:860px;margin:0 auto;padding:24px 16px}
h1{font-size:26px} h2{margin-top:36px;border-bottom:2px solid #e3e7f0;padding-bottom:6px}
.kpis{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0}
.kpi{background:#fff;border:1px solid #e3e7f0;border-radius:10px;padding:14px 18px;min-width:130px}
.kpi b{display:block;font-size:26px;color:#4f8ef7}
table{width:100%;border-collapse:collapse;background:#fff}
td,th{border:1px solid #e3e7f0;padding:8px 10px;font-size:13px;text-align:left}
th{background:#eef2f9}
svg{background:#fff;border:1px solid #e3e7f0;border-radius:10px;margin:8px 0}
.note{color:#777;font-size:12px}
</style></head><body><div class="wrap">
<h1>Ежемесячный отчёт: динамика категорий</h1>
<p class="note">Период: ${escapeHtml(periodStart.slice(0, 10))} — ${escapeHtml(periodEnd.slice(0, 10))} (скользящие 30 дней, сравнение с предыдущими 30). Сформировано: ${dateLabel}. <a href="/export/products.json">Исходные данные (JSON)</a>.</p>

<h2>Месяц в цифрах</h2>
<div class="kpis">
<div class="kpi"><span>найдено записей</span><b>${s.found}</b></div>
<div class="kpi"><span>после дедупликации</span><b>${s.afterDedup}</b></div>
<div class="kpi"><span>прошло анализ</span><b>${s.analyzed}</b></div>
<div class="kpi"><span>новых продуктов</span><b>${s.newProducts}</b></div>
<div class="kpi"><span>к прошлому месяцу</span><b>${s.newProducts - s.prevNewProducts >= 0 ? "+" : ""}${s.newProducts - s.prevNewProducts}</b></div>
</div>

<h2>Категории: растут и падают</h2>
${charts.categories}
<table><tr><th>Категория</th><th>За месяц</th><th>Прошлый месяц</th><th>Δ</th></tr>
${s.categoryDynamics
    .map((c) => `<tr><td>${escapeHtml(c.label)}</td><td>${c.current}</td><td>${c.previous}</td><td>${deltaStr(c.delta)}</td></tr>`)
    .join("") || `<tr><td colspan="4">нет данных</td></tr>`}
</table>
<p class="note">${growth.length ? `Растут: ${growth.slice(0, 5).map((g) => escapeHtml(g.label)).join(", ")}.` : "Существенного роста категорий за период нет."}</p>

<h2>Недельная динамика внутри месяца</h2>
${charts.weekly}

<h2>Повторяющиеся функции (стали повторяться за месяц)</h2>
${charts.features}

<h2>Идеи для быстрой реализации (адаптация ≥ 4)</h2>
<table><tr><th>#</th><th>Продукт</th><th>Итог</th><th>Адаптация</th><th>Карточка</th></tr>
${s.quickWins
    .map((p, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(p.name)}</td><td><b>${p.overall}</b></td><td>${p.adaptation}</td><td><a href="/products/${p.id}">открыть</a></td></tr>`)
    .join("") || `<tr><td colspan="5">нет данных</td></tr>`}
</table>

<h2>Находки, замеченные в нескольких источниках</h2>
<table><tr><th>Продукт</th><th>Источников</th><th>Карточка</th></tr>
${s.multiSource
    .map((m) => `<tr><td>${escapeHtml(m.name)}</td><td>${m.sources}</td><td><a href="/products/${m.id}">открыть</a></td></tr>`)
    .join("") || `<tr><td colspan="3">нет данных</td></tr>`}
</table>

<h2>Что доработать в ваших проектах</h2>
<table><tr><th>Проект</th><th>Продукт</th><th>Рекомендация</th><th>Основание</th><th>Сложность</th></tr>
${s.projectWork
    .map(
      (m) =>
        `<tr><td>${escapeHtml(m.project)}</td><td>${escapeHtml(m.product)}</td><td>${escapeHtml(m.recommendation)}</td><td>${escapeHtml(m.reason)}</td><td>${escapeHtml(m.effort)}</td></tr>`
    )
    .join("") || `<tr><td colspan="5">нет данных</td></tr>`}
</table>

<p class="note">Отчёт сформирован системой разведки. Скачать: <a href="/reports">история отчётов</a> (HTML / Markdown / JSON).</p>
</div></body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
