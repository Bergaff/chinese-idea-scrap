// LLM-слой (раздел 13 ТЗ): вызов модели, строгая JSON-валидация, повтор при ошибке схемы,
// перевод фрагментов и структурный анализ.

import type { AnalysisResult, Env, TranslationResult } from "../types";
import { recordLlmUsage } from "./usage";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export interface LlmConfig {
  provider: "workers_ai" | "openai_compatible" | "none";
  model: string;
  baseUrl?: string;
  apiKey?: string;
}

export function resolveLlmConfig(env: Env): LlmConfig {
  const provider = env.LLM_PROVIDER ?? (env.AI ? "workers_ai" : env.LLM_BASE_URL ? "openai_compatible" : "none");
  const model =
    env.LLM_MODEL ??
    (provider === "workers_ai" ? "@cf/moonshotai/kimi-k2-instruct" : "gpt-4o-mini");
  return {
    provider,
    model,
    baseUrl: env.LLM_BASE_URL,
    apiKey: env.LLM_API_KEY,
  };
}

export function llmAvailable(cfg: LlmConfig): boolean {
  if (cfg.provider === "none") return false;
  if (cfg.provider === "openai_compatible") return Boolean(cfg.baseUrl && cfg.apiKey);
  return true; // workers_ai — биндинг
}

export async function chatJson(
  env: Env,
  cfg: LlmConfig,
  messages: ChatMessage[],
  opts?: { maxTokens?: number; temperature?: number; timeoutMs?: number; purpose?: string }
): Promise<string> {
  const timeoutMs = opts?.timeoutMs ?? 90_000;
  const maxTokens = opts?.maxTokens ?? 3000;
  const temperature = opts?.temperature ?? 0.2;
  const purpose = opts?.purpose ?? "";

  if (cfg.provider === "workers_ai") {
    if (!env.AI) throw new Error("AI binding недоступен");
    const t0 = Date.now();
    let usage = { prompt: 0, completion: 0, hit: 0 };
    let ok = false;
    try {
      const res = (await env.AI.run(cfg.model, {
        messages,
        max_tokens: maxTokens,
        temperature,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any)) as { response?: string; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      if (!res?.response) throw new Error("Workers AI вернул пустой ответ");
      usage = { prompt: res.usage?.prompt_tokens ?? 0, completion: res.usage?.completion_tokens ?? 0, hit: 0 };
      ok = true;
      return res.response;
    } finally {
      // Учёт расходов: одна запись на вызов, не ломает конвейер при сбое учёта.
      await recordLlmUsage(env, {
        purpose,
        provider: "workers_ai",
        model: cfg.model,
        promptTokens: usage.prompt,
        completionTokens: usage.completion,
        cacheHitTokens: usage.hit,
        latencyMs: Date.now() - t0,
        ok,
      });
    }
  }
  if (cfg.provider === "openai_compatible") {
    if (!cfg.baseUrl || !cfg.apiKey) throw new Error("LLM_BASE_URL / LLM_API_KEY не заданы");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const t0 = Date.now();
    let usage = { prompt: 0, completion: 0, hit: 0 };
    let ok = false;
    try {
      const r = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model: cfg.model, messages, max_tokens: maxTokens, temperature }),
        signal: ctrl.signal,
      });
      if (!r.ok) throw new Error(`LLM HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
      const data = (await r.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number };
      };
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error("LLM вернул пустой ответ");
      usage = {
        prompt: data.usage?.prompt_tokens ?? 0,
        completion: data.usage?.completion_tokens ?? 0,
        hit: data.usage?.prompt_cache_hit_tokens ?? 0,
      };
      ok = true;
      return content;
    } finally {
      clearTimeout(t);
      await recordLlmUsage(env, {
        purpose,
        provider: cfg.provider,
        model: cfg.model,
        promptTokens: usage.prompt,
        completionTokens: usage.completion,
        cacheHitTokens: usage.hit,
        latencyMs: Date.now() - t0,
        ok,
      });
    }
  }
  throw new Error("LLM отключён (LLM_PROVIDER=none)");
}

/** Вытащить JSON из ответа модели (модель может добавить ```json-ограждение или текст вокруг). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]! : text;
  const start = candidate.search(/[{[]/);
  if (start === -1) throw new Error("JSON не найден в ответе модели");
  const openChar = candidate[start];
  const closeChar = openChar === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return JSON.parse(candidate.slice(start, i + 1));
    }
  }
  throw new Error("Некорректный JSON в ответе модели");
}

// --- Валидация по схеме (собственный минимальный валидатор) ---

export type JsonSchema = {
  type: "object";
  required?: string[];
  properties: Record<string, JsonSchemaProp>;
};

export type JsonSchemaProp =
  | { type: "string"; minLength?: number }
  | { type: "number"; min?: number; max?: number }
  | { type: "boolean" }
  | { type: "string[]" }
  | { type: "object[]"; minLength?: number; fields?: Record<string, "string" | "number"> }
  | { type: "any" };

/** Возвращает список ошибок; пустой список = валидно. */
export function validateAgainstSchema(value: unknown, schema: JsonSchema): string[] {
  const errors: string[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [`корень должен быть объектом`];
  }
  const obj = value as Record<string, unknown>;
  for (const key of schema.required ?? []) {
    if (!(key in obj)) errors.push(`отсутствует поле "${key}"`);
  }
  for (const [key, prop] of Object.entries(schema.properties)) {
    const v = obj[key];
    if (v === undefined || v === null) continue;
    switch (prop.type) {
      case "string":
        if (typeof v !== "string") errors.push(`"${key}": ожидалась строка`);
        else if (prop.minLength && v.length < prop.minLength) errors.push(`"${key}": слишком короткая строка`);
        break;
      case "number": {
        if (typeof v !== "number" || !Number.isFinite(v)) errors.push(`"${key}": ожидалось число`);
        else if (prop.min != null && v < prop.min) errors.push(`"${key}": < ${prop.min}`);
        else if (prop.max != null && v > prop.max) errors.push(`"${key}": > ${prop.max}`);
        break;
      }
      case "boolean":
        if (typeof v !== "boolean") errors.push(`"${key}": ожидался boolean`);
        break;
      case "string[]":
        if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) errors.push(`"${key}": ожидался массив строк`);
        break;
      case "object[]": {
        if (!Array.isArray(v)) {
          errors.push(`"${key}": ожидался массив объектов`);
          break;
        }
        if (prop.minLength && v.length < prop.minLength) errors.push(`"${key}": слишком короткий массив`);
        for (const item of v) {
          if (typeof item !== "object" || item === null) {
            errors.push(`"${key}": элемент не объект`);
            break;
          }
          for (const [f, t] of Object.entries(prop.fields ?? {})) {
            const fv = (item as Record<string, unknown>)[f];
            if (t === "string" && typeof fv !== "string") errors.push(`"${key}[].${f}": ожидалась строка`);
            if (t === "number" && typeof fv !== "number") errors.push(`"${key}[].${f}": ожидалось число`);
          }
        }
        break;
      }
      default:
        break;
    }
  }
  return errors;
}

/** Модель не должна выдавать свободный текст как результат: JSON-валидация обязательна. */
export async function chatJsonValidated(
  env: Env,
  cfg: LlmConfig,
  messages: ChatMessage[],
  schema: JsonSchema,
  opts?: { maxTokens?: number; maxRetries?: number; purpose?: string }
): Promise<{ data: Record<string, unknown>; attempts: number }> {
  const maxRetries = opts?.maxRetries ?? 2;
  let lastErrors: string[] = [];
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const extra: ChatMessage[] =
      lastErrors.length > 0
        ? [
            {
              role: "user",
              content: `Предыдущий ответ не прошёл JSON-валидацию. Ошибки: ${lastErrors.join("; ")}. Верни ИСПРАВЛЕННЫЙ ответ строго в том же JSON-формате, без пояснений.`,
            },
          ]
        : [];
    let raw: string;
    try {
      raw = await chatJson(env, cfg, [...messages, ...extra], { maxTokens: opts?.maxTokens, purpose: opts?.purpose });
    } catch (e) {
      // Транспортная ошибка (таймаут/сеть) — считаем попыткой.
      lastErrors = [String(e).slice(0, 300)];
      continue;
    }
    let parsed: unknown;
    try {
      parsed = extractJson(raw);
    } catch (e) {
      lastErrors = [String(e).slice(0, 300)];
      continue;
    }
    const errs = validateAgainstSchema(parsed, schema);
    if (errs.length === 0) {
      return { data: parsed as Record<string, unknown>, attempts: attempt };
    }
    lastErrors = errs;
  }
  throw new Error(`JSON-валидация не пройдена после ${maxRetries + 1} попыток: ${lastErrors.join("; ")}`);
}

// --- Схемы ответов модели ---

export const TRANSLATION_SCHEMA: JsonSchema = {
  type: "object",
  required: ["literal_translation", "normalized_meaning"],
  properties: {
    literal_translation: { type: "string", minLength: 2 },
    normalized_meaning: { type: "string", minLength: 2 },
    translation_confidence: { type: "number", min: 0, max: 1 },
    ambiguous_terms: { type: "string[]" },
  },
};

export const ANALYSIS_SCHEMA: JsonSchema = {
  type: "object",
  required: ["product_name_original", "category", "problem", "solution", "features"],
  properties: {
    product_name: { type: "string" },
    product_name_original: { type: "string" },
    category: { type: "string", minLength: 2 },
    target_users: { type: "string[]" },
    problem: { type: "string", minLength: 2 },
    solution: { type: "string", minLength: 2 },
    core_mechanic: { type: "string" },
    features: { type: "object[]", minLength: 1, fields: { original: "string", ru: "string", type: "string" } },
    pricing: { type: "object[]", fields: { plan: "string", price: "string", currency: "string", period: "string", notes: "string" } },
    monetization_model: { type: "string" },
    claimed_metrics: { type: "object[]", fields: { text_original: "string", text_ru: "string" } },
    user_complaints: { type: "string[]" },
    requested_features: { type: "string[]" },
    distribution_channels: { type: "string[]" },
    open_source: { type: "boolean" },
    license: { type: "string" },
    adaptation_opportunities: { type: "string[]" },
    legal_risks: { type: "string[]" },
    uncertainties: { type: "string[]" },
    confidence: { type: "number", min: 0, max: 1 },
    adaptation_est_days: { type: "number", min: 0, max: 400 },
  },
};

const MODEL_RULES_RU = `Ты — аналитик китайских цифровых продуктов. Правила (нарушать нельзя):
- Не выдумывай метрики и числа, которых нет в тексте.
- Заявленный автором доход — это заявление, а не факт: помещай его в claimed_metrics, не в решение/проблему.
- Не удаляй и не перефразируй китайский оригинал: поля original сохраняют текст как есть.
- Различай термины: 流水 (оборот), 收入 (выручка), 利润 (прибыль), 月入 (доход за месяц), 用户 (пользователи), 付费用户 (платящие пользователи), 日活 (DAU), 月活 (MAU), 曝光 (показы).
- Числа, валюты (¥, 元, RMB) и единицы сохраняй как в оригинале.
- Не смешивай несколько разных продуктов в один ответ.
- Не считай идею юридически свободной: если есть код/дизайн/контент — укажи это в legal_risks.
- Если данных мало — заполни uncertainties и снизь confidence.
- Отвечай ТОЛЬКО одним JSON-объектом на русском языке (китайский оригинал — в полях original), без markdown-ограждений.`;

export function buildTranslationMessages(fragment: string, context: string): ChatMessage[] {
  return [
    { role: "system", content: MODEL_RULES_RU },
    {
      role: "user",
      content: `Переведи фрагмент на русский. Контекст: ${context || "—"}.
Фрагмент:
"""
${fragment.slice(0, 3000)}
"""
Формат ответа (JSON):
{"literal_translation": "дословный перевод", "normalized_meaning": "нормализованный смысл без маркетинговых преувеличений", "translation_confidence": 0.0-1.0, "ambiguous_terms": ["термины с неоднозначным смыслом"]}`,
    },
  ];
}

export function buildAnalysisMessages(title: string, fragments: { label: string; text: string }[]): ChatMessage[] {
  const fragText = fragments.map((f) => `[${f.label}]\n${f.text.slice(0, 2500)}`).join("\n\n");
  return [
    { role: "system", content: MODEL_RULES_RU },
    {
      role: "user",
      content: `Проанализируй китайский цифровой продукт по фрагментам ниже. Заголовок: ${title}
Фрагменты:
${fragText}

Верни JSON по схеме:
{"product_name":"название на русском","product_name_original":"оригинальное китайское название","category":"категория по-русски (макс 3 слова)","target_users":["аудитория"],"problem":"какую проблему решает","solution":"как решает","core_mechanic":"ключевая продуктовая механика одним предложением","features":[{"original":"функция на китайском","ru":"по-русски","type":"core|monetization|requested"}],"pricing":[{"plan":"название тарифа","price":"число","currency":"¥/USD","period":"месяц|год|разово","notes":""}],"monetization_model":"subscription|freemium|paid_license|ads|donation|commission|usage_based|paid_per_use|free|unknown","claimed_metrics":[{"text_original":"","text_ru":"заявление автора о метриках/доходе"}],"user_complaints":["жалобы пользователей"],"requested_features":["запрошенные функции"],"distribution_channels":["каналы дистрибуции: 小红书, WeChat, V2EX и т.п."],"open_source":false,"license":"MIT|GPL|Apache-2.0|unknown","adaptation_opportunities":["что можно адаптировать"],"legal_risks":["юридические риски"],"uncertainties":["что неясно"],"confidence":0.0-1.0,"adaptation_est_days":число_дней_на_адаптацию_оценкой}`,
    },
  ];
}

export function buildMatchMessages(productSummary: string, projectSummary: string): ChatMessage[] {
  return [
    { role: "system", content: MODEL_RULES_RU },
    {
      role: "user",
      content: `Сопоставь продукт с проектом пользователя и объясни рекомендацию.
Продукт: ${productSummary}
Проект пользователя: ${projectSummary}
Верни JSON: {"match_type":"same_audience|feature_add|competitor|distribution","reason":"обоснование по-русски с фактами из текстов","recommended_feature":"какую функцию добавить","estimated_effort_days":число,"match_score":0.0-1.0,"confidence":"low|medium|high"}`,
    },
  ];
}

// --- Нормализация результатов модели в строгие типы ---

export function asAnalysisResult(data: Record<string, unknown>): AnalysisResult {
  const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") as string[] : []);
  const objArr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => typeof x === "object" && x !== null) as Record<string, unknown>[] : []);
  const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
  const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    product_name: str(data.product_name),
    product_name_original: str(data.product_name_original) || str(data.product_name),
    category: str(data.category, "прочее"),
    target_users: arr(data.target_users),
    problem: str(data.problem),
    solution: str(data.solution),
    core_mechanic: str(data.core_mechanic),
    features: objArr(data.features).map((f) => ({
      original: str(f.original),
      ru: str(f.ru),
      type: ["core", "monetization", "requested"].includes(str(f.type)) ? str(f.type) : "core",
    })),
    pricing: objArr(data.pricing).map((p) => ({
      plan: str(p.plan),
      price: str(p.price),
      currency: str(p.currency, "¥"),
      period: str(p.period),
      notes: str(p.notes),
    })),
    monetization_model: str(data.monetization_model, "unknown"),
    claimed_metrics: objArr(data.claimed_metrics).map((m) => ({
      text_original: str(m.text_original),
      text_ru: str(m.text_ru),
      source_url: str(m.source_url) || undefined,
    })),
    user_complaints: arr(data.user_complaints),
    requested_features: arr(data.requested_features),
    distribution_channels: arr(data.distribution_channels),
    open_source: data.open_source === true,
    license: str(data.license, "unknown"),
    adaptation_opportunities: arr(data.adaptation_opportunities),
    legal_risks: arr(data.legal_risks),
    uncertainties: arr(data.uncertainties),
    confidence: num(data.confidence, 0.4),
    adaptation_est_days: typeof data.adaptation_est_days === "number" ? data.adaptation_est_days : undefined,
  };
}

export function asTranslationResult(data: Record<string, unknown>, original: string): TranslationResult {
  const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") as string[] : []);
  return {
    original,
    literal_translation: typeof data.literal_translation === "string" ? data.literal_translation : "",
    normalized_meaning: typeof data.normalized_meaning === "string" ? data.normalized_meaning : "",
    translation_confidence: typeof data.translation_confidence === "number" ? data.translation_confidence : 0.5,
    ambiguous_terms: arr(data.ambiguous_terms),
  };
}
