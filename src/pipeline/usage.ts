// Учёт расходов на LLM-запросы (важное требование владельца).
// Каждый вызов модели → строка в llm_usage с токенами и стоимостью в USD.
// Цены хранятся в settings (USD за 1M токенов), меняются из панели /jobs.

import type { Env } from "../types";

export interface LlmPrices {
  input1m: number;
  cacheHit1m: number;
  output1m: number;
}

/** Дефолты для deepseek-chat. Сверять с https://platform.deepseek.com/#pricing */
export const DEFAULT_PRICES: LlmPrices = { input1m: 0.27, cacheHit1m: 0.07, output1m: 1.1 };

export async function getLlmPrices(env: Env): Promise<LlmPrices> {
  try {
    const rows = (
      await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('llm_price_input_1m','llm_price_cache_hit_1m','llm_price_output_1m')").all<{
        key: string;
        value: string;
      }>()
    ).results ?? [];
    const get = (k: string, d: number) => {
      const raw = rows.find((r) => r.key === k)?.value;
      const n = raw != null ? Number(raw) : NaN;
      return Number.isFinite(n) && n >= 0 ? n : d;
    };
    return {
      input1m: get("llm_price_input_1m", DEFAULT_PRICES.input1m),
      cacheHit1m: get("llm_price_cache_hit_1m", DEFAULT_PRICES.cacheHit1m),
      output1m: get("llm_price_output_1m", DEFAULT_PRICES.output1m),
    };
  } catch {
    return { ...DEFAULT_PRICES };
  }
}

export async function setLlmPrices(env: Env, prices: Partial<LlmPrices>): Promise<void> {
  const entries: [string, number][] = [
    ["llm_price_input_1m", prices.input1m],
    ["llm_price_cache_hit_1m", prices.cacheHit1m],
    ["llm_price_output_1m", prices.output1m],
  ].filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] >= 0);
  for (const [key, value] of entries) {
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(key, String(value))
      .run();
  }
}

/** Стоимость запроса в USD. Чистая функция (тестируется).
 *  При известном разбиении кеша DeepSeek: hit по cacheHit1m, остальной вход — по input1m. */
export function costUsd(
  p: { promptTokens: number; completionTokens: number; cacheHitTokens?: number },
  prices: LlmPrices
): number {
  const prompt = Math.max(0, p.promptTokens);
  const completion = Math.max(0, p.completionTokens);
  const hit = Math.min(Math.max(0, p.cacheHitTokens ?? 0), prompt);
  const inputCost = hit > 0 ? (hit / 1e6) * prices.cacheHit1m + ((prompt - hit) / 1e6) * prices.input1m : (prompt / 1e6) * prices.input1m;
  const outputCost = (completion / 1e6) * prices.output1m;
  const total = inputCost + outputCost;
  return Math.round(total * 1e6) / 1e6; // до 0.000001 USD
}

export interface UsageRecord {
  purpose?: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  cacheHitTokens?: number;
  latencyMs: number;
  ok: boolean;
}

/** Записать вызов модели. Никогда не бросает исключение — учёт не должен ронять конвейер. */
export async function recordLlmUsage(env: Env, rec: UsageRecord): Promise<void> {
  try {
    const prices = await getLlmPrices(env);
    const cost = rec.ok ? costUsd(rec, prices) : 0;
    await env.DB.prepare(
      `INSERT INTO llm_usage (purpose, provider, model, prompt_tokens, completion_tokens, cache_hit_tokens, cost_usd, latency_ms, ok)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        rec.purpose ?? "",
        rec.provider,
        rec.model,
        Math.max(0, rec.promptTokens | 0),
        Math.max(0, rec.completionTokens | 0),
        Math.max(0, rec.cacheHitTokens ?? 0),
        cost,
        Math.max(0, rec.latencyMs | 0),
        rec.ok ? 1 : 0
      )
      .run();
  } catch {
    // учёт вторичен — не ломаем обработку
  }
}

export interface UsageTotals {
  totalUsd: number;
  monthUsd: number;
  requests: number;
  failed: number;
  promptTokens: number;
  completionTokens: number;
}

export async function getUsageTotals(env: Env): Promise<UsageTotals> {
  const t = async (sql: string, ...bind: unknown[]) =>
    (await env.DB.prepare(sql).bind(...bind).first<Record<string, number>>()) ?? {};
  const all = await t(
    `SELECT COALESCE(SUM(cost_usd),0) totalUsd,
            COALESCE(SUM(prompt_tokens),0) promptTokens,
            COALESCE(SUM(completion_tokens),0) completionTokens,
            COUNT(*) requests,
            COALESCE(SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END),0) failed
     FROM llm_usage`
  );
  const month = await t("SELECT COALESCE(SUM(cost_usd),0) monthUsd FROM llm_usage WHERE created_at > datetime('now','-30 days')");
  return {
    totalUsd: Number(all.totalUsd ?? 0),
    monthUsd: Number(month.monthUsd ?? 0),
    requests: Number(all.requests ?? 0),
    failed: Number(all.failed ?? 0),
    promptTokens: Number(all.promptTokens ?? 0),
    completionTokens: Number(all.completionTokens ?? 0),
  };
}

export interface UsageRow {
  id: number;
  created_at: string;
  purpose: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: number;
  latency_ms: number;
  ok: number;
}

export async function listRecentUsage(env: Env, limit = 15): Promise<UsageRow[]> {
  return (
    (
      await env.DB.prepare(
        "SELECT id, created_at, purpose, model, prompt_tokens, completion_tokens, cost_usd, latency_ms, ok FROM llm_usage ORDER BY id DESC LIMIT ?"
      )
        .bind(limit)
        .all<UsageRow>()
    ).results ?? []
  );
}
