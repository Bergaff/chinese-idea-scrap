// Серверная генерация SVG-диаграмм (раздел 9.4 ТЗ): кириллица + иероглифы, легенда,
// дата формирования, ссылка на данные, адаптивность (viewBox).

import { safeJsonParse } from "../pipeline/normalize";

const PALETTE = ["#4f8ef7", "#f76e5c", "#3bb273", "#e2b93b", "#9b5de5", "#f15bb5", "#00bbf9", "#fee440", "#6d597a", "#38b000"];

export interface ChartMeta {
  title: string;
  dataUrl: string; // ссылка на исходные данные
  dateLabel: string;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function metaBlock(meta: ChartMeta, w: number, h: number): string {
  return `<g font-family="system-ui, sans-serif" fill="#555">
    <text x="16" y="26" font-size="16" font-weight="600" fill="#1a1a2e">${esc(meta.title)}</text>
    <text x="${w - 16}" y="26" font-size="11" text-anchor="end">сформировано: ${esc(meta.dateLabel)}</text>
    <text x="${w - 16}" y="42" font-size="11" text-anchor="end">данные: <a href="${esc(meta.dataUrl)}"><tspan fill="#4f8ef7" text-decoration="underline">${esc(meta.dataUrl.slice(0, 48))}</tspan></a></text>
  </g>
  <line x1="16" y1="52" x2="${w - 16}" y2="52" stroke="#ddd" />`;
}

export function svgWrap(id: string, w: number, h: number, body: string, meta: ChartMeta): string {
  return `<svg id="${id}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px" role="img" aria-label="${esc(meta.title)}">
${metaBlock(meta, w, h)}
${body}
</svg>`;
}

export function categoryColor(categories: string[], category: string): string {
  const i = categories.indexOf(category);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length]!;
}

// --- Пузырьковая диаграмма «спрос — лёгкость адаптации» (раздел 9.4) ---

export interface BubblePoint {
  x: number; // demand 0..5
  y: number; // adaptation 0..5
  size: number; // overall 0..5
  label: string;
  category: string;
  productId: number;
  confirmed: boolean; // достаточно данных? (не подтверждённая карточка — пустая)
}

export function bubbleChart(points: BubblePoint[], categories: string[], meta: ChartMeta): string {
  const w = 760;
  const h = 520;
  const plot = { x0: 70, y0: 70, x1: 560, y1: 470 };
  const mapX = (v: number) => plot.x0 + (v / 5) * (plot.x1 - plot.x0);
  const mapY = (v: number) => plot.y1 - (v / 5) * (plot.y1 - plot.y0);
  const parts: string[] = [];

  // Оси и сетка
  for (let i = 0; i <= 5; i++) {
    parts.push(`<line x1="${mapX(i)}" y1="${plot.y0}" x2="${mapX(i)}" y2="${plot.y1}" stroke="#eee" />`);
    parts.push(`<line x1="${plot.x0}" y1="${mapY(i)}" x2="${plot.x1}" y2="${mapY(i)}" stroke="#eee" />`);
    parts.push(`<text x="${mapX(i)}" y="${plot.y1 + 18}" font-size="11" text-anchor="middle" fill="#888" font-family="system-ui, sans-serif">${i}</text>`);
    parts.push(`<text x="${plot.x0 - 10}" y="${mapY(i) + 4}" font-size="11" text-anchor="end" fill="#888" font-family="system-ui, sans-serif">${i}</text>`);
  }
  parts.push(`<text x="${(plot.x0 + plot.x1) / 2}" y="${plot.y1 + 42}" font-size="13" text-anchor="middle" fill="#333" font-family="system-ui, sans-serif">Спрос →</text>`);
  parts.push(`<text x="24" y="${(plot.y0 + plot.y1) / 2}" font-size="13" text-anchor="middle" fill="#333" font-family="system-ui, sans-serif" transform="rotate(-90 24 ${(plot.y0 + plot.y1) / 2})">Лёгкость адаптации →</text>`);

  // Пузыри: размер ∝ overall_score, контур сплошной у подтверждённых, пунктир у неподтверждённых
  for (const p of points) {
    const r = 6 + p.size * 4.5;
    const color = categoryColor(categories, p.category);
    const dash = p.confirmed ? "" : ` stroke-dasharray="4 3"`;
    parts.push(
      `<circle cx="${mapX(p.x).toFixed(1)}" cy="${mapY(p.y).toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" fill-opacity="0.45" stroke="${color}" stroke-width="1.5"${dash}><title>${esc(p.label)} — спрос ${p.x}, адаптация ${p.y}, итог ${p.size}${p.confirmed ? "" : " (неподтверждённая)"}</title></circle>`
    );
  }
  // Подписи для крупных точек
  const labeled = [...points].sort((a, b) => b.size - a.size).slice(0, 8);
  for (const p of labeled) {
    parts.push(
      `<text x="${mapX(p.x).toFixed(1)}" y="${(mapY(p.y) - (6 + p.size * 4.5) - 4).toFixed(1)}" font-size="10" text-anchor="middle" fill="#333" font-family="system-ui, sans-serif">${esc(p.label.slice(0, 18))}</text>`
    );
  }

  // Легенда
  let lx = plot.x1 + 16;
  let ly = plot.y0 + 4;
  const legend: string[] = [];
  legend.push(`<text x="${lx}" y="${ly}" font-size="11" font-weight="600" fill="#333" font-family="system-ui, sans-serif">Категории:</text>`);
  ly += 16;
  for (const c of categories.slice(0, 10)) {
    legend.push(`<rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" fill="${categoryColor(categories, c)}" fill-opacity="0.5" stroke="${categoryColor(categories, c)}" />`);
    legend.push(`<text x="${lx + 14}" y="${ly}" font-size="10" fill="#444" font-family="system-ui, sans-serif">${esc(c.length > 16 ? c.slice(0, 16) + "…" : c)}</text>`);
    ly += 15;
  }
  legend.push(`<circle cx="${lx + 5}" cy="${ly + 3}" r="5" fill="none" stroke="#666" stroke-width="1.5" />`);
  legend.push(`<text x="${lx + 14}" y="${ly + 7}" font-size="10" fill="#444" font-family="system-ui, sans-serif">неподтверждённая</text>`);
  legend.push(`<text x="${lx}" y="${ly + 24}" font-size="10" fill="#666" font-family="system-ui, sans-serif">размер = итоговый балл</text>`);
  parts.push(`<g>${legend.join("")}</g>`);

  return svgWrap("chart-bubble", w, h, parts.join(""), meta);
}

// --- Горизонтальные полосы (повторяющиеся функции, категории) ---

export function barChart(rows: { label: string; value: number }[], meta: ChartMeta, id = "chart-bar", color = "#4f8ef7"): string {
  const w = 760;
  const rowH = 26;
  const h = 70 + Math.max(1, rows.length) * rowH + 30;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const parts: string[] = [];
  let y = 70;
  for (const r of rows) {
    const bw = (r.value / max) * 560;
    parts.push(`<rect x="200" y="${y}" width="${bw.toFixed(1)}" height="16" rx="3" fill="${color}" fill-opacity="0.75"><title>${esc(r.label)}: ${r.value}</title></rect>`);
    parts.push(`<text x="194" y="${y + 12}" font-size="11" text-anchor="end" fill="#333" font-family="system-ui, sans-serif">${esc(r.label.length > 34 ? r.label.slice(0, 34) + "…" : r.label)}</text>`);
    parts.push(`<text x="${200 + bw + 6}" y="${y + 12}" font-size="11" fill="#555" font-family="system-ui, sans-serif">${r.value}</text>`);
    y += rowH;
  }
  return svgWrap(id, w, h, parts.join(""), meta);
}

// --- Линия (динамика обнаружения) ---

export function lineChart(points: { label: string; value: number }[], meta: ChartMeta): string {
  const w = 760;
  const h = 300;
  const plot = { x0: 70, y0: 60, x1: 620, y1: 250 };
  const max = Math.max(1, ...points.map((p) => p.value));
  const stepX = points.length > 1 ? (plot.x1 - plot.x0) / (points.length - 1) : 0;
  const mapY = (v: number) => plot.y1 - (v / max) * (plot.y1 - plot.y0);
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${(plot.x0 + i * stepX).toFixed(1)},${mapY(p.value).toFixed(1)}`).join(" ");
  const parts: string[] = [];
  for (let gy = 0; gy <= 4; gy++) {
    const yv = (max / 4) * gy;
    parts.push(`<line x1="${plot.x0}" y1="${mapY(yv).toFixed(1)}" x2="${plot.x1}" y2="${mapY(yv).toFixed(1)}" stroke="#eee" />`);
    parts.push(`<text x="${plot.x0 - 8}" y="${(mapY(yv) + 4).toFixed(1)}" font-size="10" text-anchor="end" fill="#888" font-family="system-ui, sans-serif">${yv % 1 === 0 ? yv : yv.toFixed(1)}</text>`);
  }
  parts.push(`<path d="${path}" fill="none" stroke="#4f8ef7" stroke-width="2.5" />`);
  points.forEach((p, i) => {
    parts.push(`<circle cx="${(plot.x0 + i * stepX).toFixed(1)}" cy="${mapY(p.value).toFixed(1)}" r="3.5" fill="#4f8ef7"><title>${esc(p.label)}: ${p.value}</title></circle>`);
    if (i % Math.ceil(points.length / 8) === 0 || i === points.length - 1) {
      parts.push(`<text x="${(plot.x0 + i * stepX).toFixed(1)}" y="${plot.y1 + 18}" font-size="10" text-anchor="middle" fill="#777" font-family="system-ui, sans-serif">${esc(p.label)}</text>`);
    }
  });
  return svgWrap("chart-line", w, h, parts.join(""), meta);
}

// --- Кольцевая диаграмма (распределение по категориям) ---

export function donutChart(rows: { label: string; value: number }[], meta: ChartMeta, id = "chart-donut"): string {
  const w = 760;
  const h = 340;
  const cx = 190;
  const cy = 195;
  const r = 110;
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  let angle = -Math.PI / 2;
  const parts: string[] = [];
  rows.slice(0, 10).forEach((row, i) => {
    const frac = row.value / total;
    const a2 = angle + frac * Math.PI * 2;
    const large = frac > 0.5 ? 1 : 0;
    const x1 = cx + r * Math.cos(angle);
    const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(a2);
    const y2 = cy + r * Math.sin(a2);
    if (frac > 0.001) {
      parts.push(`<path d="M${cx},${cy} L${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 ${large} 1 ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="${PALETTE[i % PALETTE.length]}" fill-opacity="0.75"><title>${esc(row.label)}: ${row.value}</title></path>`);
    }
    angle = a2;
  });
  parts.push(`<circle cx="${cx}" cy="${cy}" r="62" fill="#fff" />`);
  parts.push(`<text x="${cx}" y="${cy - 4}" font-size="22" font-weight="600" text-anchor="middle" fill="#1a1a2e" font-family="system-ui, sans-serif">${total}</text>`);
  parts.push(`<text x="${cx}" y="${cy + 18}" font-size="11" text-anchor="middle" fill="#777" font-family="system-ui, sans-serif">продуктов</text>`);
  let ly = 70;
  rows.slice(0, 10).forEach((row, i) => {
    parts.push(`<rect x="360" y="${ly - 10}" width="12" height="12" rx="2" fill="${PALETTE[i % PALETTE.length]}" fill-opacity="0.75" />`);
    parts.push(`<text x="380" y="${ly}" font-size="11" fill="#333" font-family="system-ui, sans-serif">${esc(row.label)} — ${row.value}</text>`);
    ly += 20;
  });
  return svgWrap(id, w, h, parts.join(""), meta);
}

// --- Схема «сигнал → возможность»: жалоба → недостающая функция → доработка → оплата ---

export interface OpportunityChain {
  product: string;
  steps: string[]; // ровно 4: сигнал, не хватает функции, доработка, оплата
}

interface ChainInput {
  name: string;
  complaints: string[];
  requested: string[];
  adaptations: string[];
  pricing: string[]; // отформатированные строки тарифов
  monetization: string;
}

/** Собрать цепочки из карточки: нужен хотя бы один сигнал (жалоба/запрос) и доработка. */
export function buildOpportunityChains(inputs: ChainInput[], limit = 5): OpportunityChain[] {
  const chains: OpportunityChain[] = [];
  for (const inp of inputs) {
    const signal = inp.complaints[0] ?? inp.requested[0];
    const adaptation = inp.adaptations[0];
    if (!signal || !adaptation) continue;
    const pay = inp.pricing[0] ?? inp.monetization ?? "";
    chains.push({
      product: inp.name,
      steps: [signal, inp.requested[0] ?? "—", adaptation, pay || "не определена"],
    });
    if (chains.length >= limit) break;
  }
  return chains;
}

/** Строки таблицы products → входы buildOpportunityChains (JSON-поля распарсиваются здесь). */
export function chainsFromRows(rows: Record<string, unknown>[], limit = 5): OpportunityChain[] {
  const inputs: ChainInput[] = rows.map((r) => {
    const pricing = safeJsonParse<{ plan?: string; price?: string; currency?: string }[]>(String(r.pricing_json ?? "[]"), []);
    const strs = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : []);
    return {
      name: String(r.name_ru || r.name_original || ""),
      complaints: strs(safeJsonParse<unknown>(String(r.complaints_json ?? "[]"), [])),
      requested: strs(safeJsonParse<unknown>(String(r.requested_features_json ?? "[]"), [])),
      adaptations: strs(safeJsonParse<unknown>(String(r.adaptation_opportunities_json ?? "[]"), [])),
      pricing: pricing.map((p) => [p.plan, p.price ? `${p.price}${p.currency ?? ""}` : ""].filter(Boolean).join(" ")),
      monetization: String(r.monetization_model ?? ""),
    };
  });
  return buildOpportunityChains(inputs, limit);
}

const STAGE_LABELS = ["Жалоба", "Не хватает функции", "Доработка в вашем продукте", "Способ оплаты"];
const STAGE_COLORS = ["#f76e5c", "#e2b93b", "#3bb273", "#4f8ef7"];

function wrapText(s: string, maxChars: number, maxLines: number): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (t.length <= maxChars) cur = t;
    else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length === maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && cur && lines[maxLines - 1] !== cur) {
    lines[maxLines - 1] = lines[maxLines - 1]!.slice(0, maxChars - 1) + "…";
  }
  return lines.length ? lines : ["—"];
}

/** Схема «сигнал → возможность»: строки — цепочки, колонки — 4 этапа (раздел 8 концепции). */
export function flowChart(chains: OpportunityChain[], meta: ChartMeta): string {
  const w = 760;
  const boxW = 172;
  const boxH = 64;
  const gapX = 16;
  const rowGap = 14;
  const titleH = 16;
  const top = 96;
  const colX = (i: number) => 16 + i * (boxW + gapX);
  const h = top + Math.max(1, chains.length) * (boxH + rowGap + titleH) + 46;
  const parts: string[] = [];

  // Заголовки этапов
  STAGE_LABELS.forEach((label, i) => {
    const cx = colX(i) + boxW / 2;
    parts.push(`<text x="${cx}" y="72" font-size="11" font-weight="600" text-anchor="middle" fill="#333" font-family="system-ui, sans-serif">${esc(label)}</text>`);
  });

  if (chains.length === 0) {
    parts.push(`<text x="${w / 2}" y="${top + 40}" font-size="13" text-anchor="middle" fill="#888" font-family="system-ui, sans-serif">Нет цепочек с полными данными: нужны жалоба или запрос функции и оценённая доработка</text>`);
  }

  chains.forEach((chain, row) => {
    const titleY = top + row * (boxH + rowGap + titleH);
    const boxY = titleY + titleH;
    parts.push(`<text x="16" y="${titleY + 11}" font-size="11" font-weight="600" fill="#1a1a2e" font-family="system-ui, sans-serif">${esc(chain.product.length > 60 ? chain.product.slice(0, 60) + "…" : chain.product)}</text>`);
    chain.steps.forEach((step, i) => {
      const x = colX(i);
      const color = STAGE_COLORS[i]!;
      parts.push(`<rect x="${x}" y="${boxY}" width="${boxW}" height="${boxH}" rx="8" fill="${color}" fill-opacity="0.10" stroke="${color}" stroke-width="1.5"><title>${esc(STAGE_LABELS[i]!)}: ${esc(step)}</title></rect>`);
      const lines = wrapText(step, 26, 4);
      lines.forEach((ln, li) => {
        parts.push(`<text x="${x + 8}" y="${boxY + 16 + li * 13}" font-size="10" fill="#222" font-family="system-ui, sans-serif">${esc(ln)}</text>`);
      });
      if (i < 3) {
        const ax = x + boxW + gapX / 2;
        parts.push(`<text x="${ax}" y="${boxY + boxH / 2 + 5}" font-size="14" text-anchor="middle" fill="#999" font-family="system-ui, sans-serif">→</text>`);
      }
    });
  });

  const noteY = h - 16;
  parts.push(`<text x="16" y="${noteY}" font-size="10" fill="#777" font-family="system-ui, sans-serif">цепочка: сигнал пользователя → недостающая функция → что встроить в ваш продукт → как за это платят (по одной цепочке на продукт, топ по итоговому баллу)</text>`);

  return svgWrap("chart-flow", w, h, parts.join(""), meta);
}
