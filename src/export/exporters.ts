// Экспорт JSON / CSV / Markdown (раздел 3 и 12 ТЗ).

import type { EvidenceRow, ProductRow, ScoresRow, UserProjectRow } from "../types";
import { safeJsonParse } from "../pipeline/normalize";

export interface ProductCardExport {
  id: number;
  name_original: string;
  name_ru: string;
  url: string;
  category: string;
  problem: string;
  solution: string;
  core_mechanic: string;
  target_users: string[];
  features: { original: string; ru: string; type: string }[];
  pricing: { plan: string; price: string; currency: string; period: string; notes?: string }[];
  monetization_model: string;
  claimed_metrics: unknown[];
  user_complaints: string[];
  requested_features: string[];
  distribution_channels: string[];
  open_source: boolean;
  license: string;
  scores: { demand: number; monetization: number; adaptation: number; novelty: number; evidence: number; overall: number; score_version: string; explanations: Record<string, string> } | null;
  evidence: { metric: string; value: string; source_url: string; observed_at: string; reliability: number }[];
  status: string;
  confidence: number;
  sources: string[];
  created_at: string;
  uncertainties: string[];
  legal_risks: string[];
}

export function productToCard(
  p: ProductRow,
  scores: ScoresRow | null,
  evidence: EvidenceRow[],
  features: { feature_original: string; feature_ru: string; feature_type: string }[],
  sources: string[]
): ProductCardExport {
  const anyP = p as unknown as Record<string, string>;
  return {
    id: p.id,
    name_original: p.name_original,
    name_ru: p.name_ru,
    url: p.canonical_url,
    category: p.category,
    problem: p.problem,
    solution: p.solution,
    core_mechanic: p.core_mechanic,
    target_users: safeJsonParse<string[]>(p.target_users_json, []),
    features: features.map((f) => ({ original: f.feature_original, ru: f.feature_ru, type: f.feature_type })),
    pricing: safeJsonParse(p.pricing_json, []),
    monetization_model: p.monetization_model,
    claimed_metrics: safeJsonParse(p.claimed_metrics_json, []),
    user_complaints: safeJsonParse<string[]>(p.complaints_json, []),
    requested_features: safeJsonParse<string[]>(p.requested_features_json, []),
    distribution_channels: safeJsonParse<string[]>(p.distribution_channels_json, []),
    open_source: p.open_source === 1,
    license: p.license,
    scores: scores
      ? {
          demand: scores.demand_score,
          monetization: scores.monetization_score,
          adaptation: scores.adaptation_score,
          novelty: scores.novelty_score,
          evidence: scores.evidence_score,
          overall: scores.overall_score,
          score_version: scores.score_version,
          explanations: safeJsonParse<Record<string, string>>(scores.explanations_json, {}),
        }
      : null,
    evidence: evidence.map((e) => ({ metric: e.metric, value: e.value, source_url: e.source_url, observed_at: e.observed_at, reliability: e.reliability })),
    status: p.status,
    confidence: p.confidence,
    sources,
    created_at: p.created_at,
    uncertainties: safeJsonParse<string[]>(anyP.uncertainties_json ?? "[]", []),
    legal_risks: safeJsonParse<string[]>(anyP.legal_risks_json ?? "[]", []),
  };
}

const CSV_COLUMNS = [
  "id", "name_original", "name_ru", "url", "category", "monetization_model", "open_source", "license",
  "demand", "monetization", "adaptation", "novelty", "evidence", "overall", "score_version", "status", "confidence", "created_at",
];

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return `"${s.replace(/"/g, '""').replace(/\n/g, " ")}"`;
}

export function productsToCsv(cards: ProductCardExport[]): string {
  const rows = [CSV_COLUMNS.join(",")];
  for (const c of cards) {
    rows.push(
      [
        c.id, c.name_original, c.name_ru, c.url, c.category, c.monetization_model, c.open_source, c.license,
        c.scores?.demand ?? "", c.scores?.monetization ?? "", c.scores?.adaptation ?? "", c.scores?.novelty ?? "",
        c.scores?.evidence ?? "", c.scores?.overall ?? "", c.scores?.score_version ?? "", c.status, c.confidence, c.created_at,
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return "\uFEFF" + rows.join("\r\n"); // BOM для корректного открытия в Excel
}

export function productToMarkdown(c: ProductCardExport): string {
  const lines: string[] = [];
  lines.push(`## ${c.name_original} — ${c.name_ru || "(перевод отсутствует)"}`);
  lines.push("");
  lines.push(`- **URL:** ${c.url}`);
  if (c.category) lines.push(`- **Категория:** ${c.category}`);
  if (c.problem) lines.push(`- **Проблема:** ${c.problem}`);
  if (c.solution) lines.push(`- **Решение:** ${c.solution}`);
  if (c.core_mechanic) lines.push(`- **Ключевая механика:** ${c.core_mechanic}`);
  if (c.target_users.length) lines.push(`- **Аудитория:** ${c.target_users.join(", ")}`);
  lines.push(`- **Монетизация:** ${c.monetization_model}`);
  if (c.open_source) lines.push(`- **Open source, лицензия:** ${c.license}`);
  if (c.pricing.length) {
    lines.push("- **Тарифы:**");
    for (const p of c.pricing) lines.push(`  - ${p.plan || "тариф"}: ${p.price || "—"} ${p.currency} / ${p.period || "разово"} ${p.notes ?? ""}`);
  }
  if (c.features.length) {
    lines.push("- **Функции:**");
    for (const f of c.features) lines.push(`  - ${f.ru || "(нет перевода)"}${f.original ? ` [${f.original}]` : ""}`);
  }
  if (c.claimed_metrics.length) {
    lines.push("- **Заявленные метрики (не подтверждены):**");
    for (const m of c.claimed_metrics as { text_ru?: string; text_original?: string }[]) {
      lines.push(`  - ${m.text_ru || m.text_original || ""}${m.text_ru && m.text_original ? ` (ориг.: ${m.text_original})` : ""}`);
    }
  }
  if (c.user_complaints.length) lines.push(`- **Жалобы пользователей:** ${c.user_complaints.join("; ")}`);
  if (c.requested_features.length) lines.push(`- **Запрошенные функции:** ${c.requested_features.join("; ")}`);
  if (c.scores) {
    lines.push(
      `- **Оценки** (${c.scores.score_version}): спрос ${c.scores.demand}, монетизация ${c.scores.monetization}, адаптация ${c.scores.adaptation}, новизна ${c.scores.novelty}, достоверность ${c.scores.evidence} → **итог ${c.scores.overall}**`
    );
  }
  if (c.evidence.length) {
    lines.push("- **Признаки спроса:**");
    for (const e of c.evidence) lines.push(`  - ${e.metric}: ${e.value} (достоверность ${e.reliability}, ${e.observed_at})${e.source_url ? ` — ${e.source_url}` : ""}`);
  }
  if (c.legal_risks.length) lines.push(`- **Юридические риски:** ${c.legal_risks.join("; ")}`);
  if (c.uncertainties.length) lines.push(`- **Неопределённости:** ${c.uncertainties.join("; ")}`);
  if (c.sources.length) lines.push(`- **Источники:** ${c.sources.join(", ")}`);
  lines.push(`- **Статус:** ${c.status}; уверенность анализа: ${c.confidence}`);
  return lines.join("\n");
}

export function productsToMarkdown(cards: ProductCardExport[]): string {
  const head = `# Подборка китайских микропродуктов\n\nЭкспортировано: ${new Date().toISOString().slice(0, 19).replace("T", " ")}\nВсего: ${cards.length}\n\n---\n\n`;
  return head + cards.map(productToMarkdown).join("\n\n---\n\n");
}

export function projectsToCsv(projects: UserProjectRow[]): string {
  const cols = ["id", "name", "description", "target_users", "existing_features", "technical_stack", "current_stage", "monetization_model", "constraints"];
  const rows = [cols.join(",")];
  for (const p of projects) {
    rows.push(
      [p.id, p.name, p.description, safeJsonParse<string[]>(p.target_users_json, []).join("; "), safeJsonParse<string[]>(p.existing_features_json, []).join("; "), p.technical_stack, p.current_stage, p.monetization_model, p.constraints]
        .map(csvCell)
        .join(",")
    );
  }
  return "\uFEFF" + rows.join("\r\n");
}

/** HTML еженедельного отчёта → Markdown (скачивание отчёта в .md, критерий приёмки №12). */
export function reportHtmlToMarkdown(html: string): string {
  let s = html;
  s = s.replace(/<style[\s\S]*?<\/style>/gi, "");
  s = s.replace(/<svg[\s\S]*?<\/svg>/gi, "_(диаграмма — см. HTML-версию отчёта)_");
  s = s.replace(/<script[\s\S]*?<\/script>/gi, "");
  s = s.replace(/<head[\s\S]*?<\/head>/gi, ""); // убирает <title> — иначе дубль заголовка
  s = s.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "\n# $1\n");
  s = s.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "\n## $1\n");
  s = s.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "\n### $1\n");
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n");
  s = s.replace(/<\/span>/gi, " "); // разделитель в блоках KPI: <span>метка</span><b>значение</b>
  s = s.replace(/<\/(ul|ol|p|div|section|tr|table)>/gi, "\n");
  s = s.replace(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi, (_m, c: string) => `${String(c).replace(/\s+/g, " ").trim()} | `);
  s = s.replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)");
  s = s.replace(/<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/gi, "**$1**");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<[^>]+>/g, "");
  s = s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  s = s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return `${s}\n`;
}
