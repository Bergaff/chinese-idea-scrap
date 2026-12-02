// Еженедельный HTML-отчёт (раздел 10 ТЗ). Отчёт автономен: инлайн-CSS, серверные SVG,
// скачивается и открывается без JS.

import type { Env } from "../types";
import { safeJsonParse } from "../pipeline/normalize";
import { barChart, bubbleChart, donutChart, lineChart } from "../ui/charts";

export interface WeeklyStats {
  found: number;
  afterDedup: number;
  analyzed: number;
  withDemand: number;
  quickAdaptation: number;
  topCategories: { label: string; value: number }[];
  repeatedFeatures: { label: string; value: number }[];
  topProducts: { id: number; name: string; name_ru: string; overall: number; demand: number; adaptation: number; confirmed: boolean }[];
  projectMatches: { product: string; project: string; recommendation: string; reason: string; effort: string }[];
  dubiousClaims: { product: string; text: string; reliability: number }[];
  newSources: { name: string; status: string }[];
  sourceErrors: { source: string; message: string; at: string }[];
  dynamics: { label: string; value: number }[];
  bubbles: { x: number; y: number; size: number; label: string; category: string; productId: number; confirmed: boolean }[];
  categories: string[];
}

const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);

export async function generateWeeklyReport(env: Env): Promise<{ id: number; stats: WeeklyStats }> {
  const end = new Date();
  const start = new Date(end.getTime() - 7 * 86400_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
  const periodStart = fmt(start);
  const periodEnd = fmt(end);

  const stats = await gatherStats(env, periodStart, periodEnd);
  const html = renderReport(stats, periodStart, periodEnd);

  const res = await env.DB.prepare("INSERT INTO weekly_reports (period_start, period_end, html, stats_json) VALUES (?,?,?,?)")
    .bind(periodStart, periodEnd, html, JSON.stringify(stats))
    .run();
  return { id: res.meta.last_row_id as number, stats };
}

export async function gatherStats(env: Env, periodStart: string, periodEnd: string): Promise<WeeklyStats> {
  const q = async (sql: string, ...bind: unknown[]) => (await env.DB.prepare(sql).bind(...bind).all<Record<string, unknown>>()).results ?? [];

  const found = (await env.DB.prepare("SELECT COUNT(*) c FROM raw_items WHERE collected_at BETWEEN ? AND ?").bind(periodStart, periodEnd).first<{ c: number }>())?.c ?? 0;
  const afterDedup = (await env.DB.prepare("SELECT COUNT(*) c FROM raw_items WHERE collected_at BETWEEN ? AND ? AND is_duplicate=0").bind(periodStart, periodEnd).first<{ c: number }>())?.c ?? 0;
  const analyzed = (await env.DB.prepare("SELECT COUNT(*) c FROM raw_items WHERE collected_at BETWEEN ? AND ? AND processing_status IN ('completed','manual_review') AND is_duplicate=0").bind(periodStart, periodEnd).first<{ c: number }>())?.c ?? 0;
  const withDemand = (await env.DB.prepare("SELECT COUNT(*) c FROM scores s JOIN products p ON p.id=s.product_id WHERE s.demand_score >= 3 AND p.created_at <= ?").bind(periodEnd).first<{ c: number }>())?.c ?? 0;
  const quickAdaptation = (await env.DB.prepare("SELECT COUNT(*) c FROM scores s JOIN products p ON p.id=s.product_id WHERE s.adaptation_score >= 4 AND p.created_at <= ?").bind(periodEnd).first<{ c: number }>())?.c ?? 0;

  const topCategoriesRows = await q(
    `SELECT p.category label, COUNT(*) value FROM products p WHERE p.created_at BETWEEN ? AND ? AND p.category != '' GROUP BY p.category ORDER BY value DESC LIMIT 8`, periodStart, periodEnd
  );
  const repeatedFeaturesRows = await q(
    `SELECT feature_ru label, COUNT(*) value FROM product_features WHERE feature_ru != '' AND feature_type='core' GROUP BY feature_ru HAVING COUNT(*) > 1 ORDER BY value DESC LIMIT 10`
  );
  const topProductsRows = await q(
    `SELECT p.id, p.name_original, p.name_ru, p.status, s.overall_score, s.demand_score, s.adaptation_score
     FROM products p JOIN scores s ON s.product_id=p.id
     WHERE p.status != 'rejected' ORDER BY s.overall_score DESC LIMIT 10`
  );
  const projectMatchRows = await q(
    `SELECT m.reason, m.recommended_feature, m.estimated_effort, m.match_score, up.name project, p.name_ru product
     FROM matches m JOIN user_projects up ON up.id=m.user_project_id JOIN products p ON p.id=m.product_id
     WHERE m.review_status != 'rejected' ORDER BY m.match_score DESC LIMIT 8`
  );
  const dubiousRows = await q(
    `SELECT p.name_ru product, e.value text, e.reliability reliability FROM evidence e JOIN products p ON p.id=e.product_id
     WHERE e.evidence_type='revenue_claim' OR e.reliability < 0.4 ORDER BY e.reliability ASC LIMIT 8`
  );
  const newSourcesRows = await q(`SELECT name, status FROM sources WHERE created_at BETWEEN ? AND ? LIMIT 10`, periodStart, periodEnd);
  const sourceErrorsRows = await q(`SELECT s.name source, el.message, el.created_at at FROM error_log el LEFT JOIN sources s ON s.id=el.source_id WHERE el.created_at BETWEEN ? AND ? AND el.level='error' ORDER BY el.created_at DESC LIMIT 10`, periodStart, periodEnd);
  const dynamicsRows = await q(
    `SELECT substr(collected_at, 1, 10) label, COUNT(*) value FROM raw_items WHERE collected_at BETWEEN ? AND ? AND is_duplicate=0 GROUP BY label ORDER BY label`, periodStart, periodEnd
  );
  const bubbleRows = await q(
    `SELECT p.id, p.name_ru, p.name_original, p.category, p.status, s.demand_score x, s.adaptation_score y, s.overall_score size
     FROM products p JOIN scores s ON s.product_id=p.id WHERE p.status != 'rejected' LIMIT 200`
  );
  const categories = [...new Set(bubbleRows.map((b) => String(b.category || "прочее")))];

  return {
    found,
    afterDedup,
    analyzed,
    withDemand,
    quickAdaptation,
    topCategories: topCategoriesRows.map((r) => ({ label: String(r.label ?? ""), value: Number(r.value) })),
    repeatedFeatures: repeatedFeaturesRows.map((r) => ({ label: String(r.label ?? ""), value: Number(r.value) })),
    topProducts: topProductsRows.map((r) => ({
      id: Number(r.id),
      name: String(r.name_original ?? ""),
      name_ru: String(r.name_ru ?? r.name_original ?? ""),
      overall: Number(r.overall_score),
      demand: Number(r.demand_score),
      adaptation: Number(r.adaptation_score),
      confirmed: String(r.status) === "confirmed",
    })),
    projectMatches: projectMatchRows.map((r) => ({
      product: String(r.product ?? ""),
      project: String(r.project ?? ""),
      recommendation: String(r.recommended_feature ?? ""),
      reason: String(r.reason ?? ""),
      effort: String(r.estimated_effort ?? ""),
    })),
    dubiousClaims: dubiousRows.map((r) => ({ product: String(r.product ?? ""), text: String(r.text ?? ""), reliability: Number(r.reliability) })),
    newSources: newSourcesRows.map((r) => ({ name: String(r.name ?? ""), status: String(r.status ?? "") })),
    sourceErrors: sourceErrorsRows.map((r) => ({ source: String(r.source ?? "—"), message: String(r.message ?? "").slice(0, 200), at: String(r.at ?? "") })),
    dynamics: dynamicsRows.map((r) => ({ label: String(r.label ?? ""), value: Number(r.value) })),
    bubbles: bubbleRows.map((b) => ({
      x: Number(b.x), y: Number(b.y), size: Number(b.size),
      label: String(b.name_ru || b.name_original || ""),
      category: String(b.category || "прочее"),
      productId: Number(b.id),
      confirmed: String(b.status) === "confirmed",
    })),
    categories,
  };
}

export function renderReport(s: WeeklyStats, periodStart: string, periodEnd: string): string {
  const dateLabel = new Date().toISOString().slice(0, 10);
  const meta = { title: "Еженедельный дайджест", dataUrl: "/export/products.json", dateLabel };
  const charts = {
    bubble: bubbleChart(s.bubbles, s.categories, meta),
    categories: donutChart(s.topCategories.length > 0 ? s.topCategories : [{ label: "нет данных", value: 0 }], meta),
    features: barChart(s.repeatedFeatures.length > 0 ? s.repeatedFeatures : [{ label: "нет данных", value: 0 }], meta, "chart-features", "#3bb273"),
    dynamics: lineChart(s.dynamics.length > 0 ? s.dynamics : [{ label: "—", value: 0 }], meta),
  };

  const li = (arr: { label: string; value: number }[], unit = "") =>
    arr.map((r) => `<li>${escapeHtml(r.label)} — <b>${r.value}</b>${unit}</li>`).join("") || "<li>нет данных</li>";

  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Еженедельный дайджест ${escapeHtml(periodStart.slice(0, 10))} — ${escapeHtml(periodEnd.slice(0, 10))}</title>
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
.zh{font-family:'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif}
svg{background:#fff;border:1px solid #e3e7f0;border-radius:10px;margin:8px 0}
.note{color:#777;font-size:12px}
.badge{display:inline-block;padding:1px 8px;border-radius:10px;font-size:11px;background:#fdf1d6;color:#8a6d1a}
</style></head><body><div class="wrap">
<h1>Еженедельный дайджест</h1>
<p class="note">Период: ${escapeHtml(periodStart.slice(0, 10))} — ${escapeHtml(periodEnd.slice(0, 10))}. Сформировано: ${dateLabel}. <a href="/export/products.json">Исходные данные (JSON)</a>.</p>

<h2>Конвейер за неделю</h2>
<div class="kpis">
<div class="kpi"><span>найдено записей</span><b>${s.found}</b></div>
<div class="kpi"><span>после дедупликации</span><b>${s.afterDedup}</b></div>
<div class="kpi"><span>прошло анализ</span><b>${s.analyzed}</b></div>
<div class="kpi"><span>со спросом ≥3</span><b>${s.withDemand}</b></div>
<div class="kpi"><span>быстрая адаптация</span><b>${s.quickAdaptation}</b></div>
</div>

<h2>Динамика обнаружения</h2>
${charts.dynamics}

<h2>Категории недели</h2>
${charts.categories}
<ul>${li(s.topCategories)}</ul>

<h2>Повторяющиеся функции</h2>
${charts.features}

<h2>Пузырьковая диаграмма: спрос — лёгкость адаптации</h2>
${charts.bubble}

<h2>Лучшие возможности недели</h2>
<table><tr><th>#</th><th>Продукт</th><th>Итог</th><th>Спрос</th><th>Адаптация</th><th>Карточка</th></tr>
${s.topProducts
    .map(
      (p, i) =>
        `<tr><td>${i + 1}</td><td><span class="zh">${escapeHtml(p.name)}</span> — ${escapeHtml(p.name_ru)}</td><td><b>${p.overall}</b></td><td>${p.demand}</td><td>${p.adaptation}</td><td>${p.confirmed ? "" : '<span class="badge">неподтверждённая</span> '}<a href="/products/${p.id}">открыть</a></td></tr>`
    )
    .join("") || "<tr><td colspan=6>нет данных</td></tr>"}
</table>

<h2>Возможности для проектов пользователя</h2>
<table><tr><th>Проект</th><th>Продукт</th><th>Рекомендация</th><th>Основание</th><th>Оценка</th></tr>
${s.projectMatches
    .map(
      (m) =>
        `<tr><td>${escapeHtml(m.project)}</td><td>${escapeHtml(m.product)}</td><td>${escapeHtml(m.recommendation)}</td><td>${escapeHtml(m.reason)}</td><td>${escapeHtml(m.effort)}</td></tr>`
    )
    .join("") || "<tr><td colspan=5>нет данных</td></tr>"}
</table>

<h2>Сомнительные и плохо подтверждённые заявления</h2>
<table><tr><th>Продукт</th><th>Заявление/показатель</th><th>Достоверность</th></tr>
${s.dubiousClaims
    .map((d) => `<tr><td>${escapeHtml(d.product)}</td><td>${escapeHtml(d.text)}</td><td>${d.reliability.toFixed(2)} — <span class="badge">не подтверждено</span></td></tr>`)
    .join("") || "<tr><td colspan=3>нет данных</td></tr>"}
</table>
<p class="note">Заявленный автором доход не считается подтверждённым без независимого источника (раздел 5.6 ТЗ).</p>

<h2>Новые источники и ошибки</h2>
<ul>
${s.newSources.map((x) => `<li>новый источник: ${escapeHtml(x.name)} (${escapeHtml(x.status)})</li>`).join("") || ""}
${s.sourceErrors.map((x) => `<li>ошибка [${escapeHtml(x.at)}] <b>${escapeHtml(x.source)}</b>: ${escapeHtml(x.message)}</li>`).join("") || "<li>ошибок за период нет</li>"}
</ul>

<h2>Инфографика</h2>
<p class="note">Экспорт диаграмм: кнопки SVG/PNG на странице «Инфографика» в панели. Этот отчёт можно скачать HTML-файлом: <a href="/reports">история отчётов</a>.</p>
</div></body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
