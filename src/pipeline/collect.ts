// Этап A — сбор + вставка с дедупликацией (разделы 5.1–5.2 ТЗ).

import { canonicalizeUrl, contentHash, dedupDecision, bigramSimilarity } from "./normalize";
import { getAdapter } from "./adapters";
import { enqueue, markSourceError, markSourceSuccess, logError } from "../queue/jobs";
import type { Env } from "../types";

export interface CollectSummary {
  sourceId: number;
  fetched: number;
  inserted: number;
  duplicates: number;
  errors: string[];
}

export async function collectSource(env: Env, sourceId: number): Promise<CollectSummary> {
  const source = await env.DB.prepare("SELECT * FROM sources WHERE id=?").bind(sourceId).first<{
    id: number; name: string; base_url: string; adapter_name: string; status: string;
  }>();
  const summary: CollectSummary = { sourceId, fetched: 0, inserted: 0, duplicates: 0, errors: [] };
  if (!source) {
    summary.errors.push(`Источник #${sourceId} не найден`);
    return summary;
  }
  if (source.status === "paused" || source.status === "requires_auth") {
    summary.errors.push(`Источник #${sourceId} в статусе ${source.status} — сбор пропущен`);
    return summary;
  }
  const adapter = getAdapter(source.adapter_name);
  if (!adapter) {
    summary.errors.push(`Адаптер "${source.adapter_name}" не зарегистрирован`);
    await markSourceError(env, sourceId, summary.errors[0]!);
    await logError(env, summary.errors[0]!, { sourceId });
    return summary;
  }

  try {
    const { items, errors } = await adapter.fetch(source.base_url, { githubToken: env.GITHUB_TOKEN });
    summary.fetched = items.length;
    summary.errors.push(...errors);
    for (const err of errors) await logError(env, err, { sourceId, level: "warning" });

    for (const item of items) {
      const inserted = await insertRawItem(env, sourceId, item, summary);
      if (inserted) summary.inserted++;
    }
    await markSourceSuccess(env, sourceId);
  } catch (e) {
    const msg = `Сбор источника "${source.name}": ${String(e).slice(0, 500)}`;
    summary.errors.push(msg);
    await markSourceError(env, sourceId, msg);
    await logError(env, msg, { sourceId });
  }
  return summary;
}

/** Вставить запись с проверкой дубликатов; false = дубликат или ошибка вставки. */
export async function insertRawItem(
  env: Env,
  sourceId: number,
  item: { url: string; title: string; author?: string; published_at?: string | null; raw_text: string; raw_html?: string; metadata?: Record<string, unknown> },
  summary?: CollectSummary
): Promise<boolean> {
  const canonical = canonicalizeUrl(item.url);
  const hash = await contentHash(item.raw_text || item.title);

  // Кандидаты на дубликат: тот же canonical, тот же hash, тот же домен (для сравнения названий).
  const domain = new URL(canonical).hostname.toLowerCase().replace(/^www\./, "");
  const existing = await env.DB.prepare(
    `SELECT id, canonical_url, content_hash, title_original, dedup_group_id FROM raw_items
     WHERE canonical_url = ?1 OR content_hash = ?2 OR (canonical_url LIKE '%'||?3||'%' AND collected_at > datetime('now','-180 days'))
     ORDER BY id LIMIT 300`
  )
    .bind(canonical, hash, `%${domain}%`)
    .all<{ id: number; canonical_url: string; content_hash: string | null; title_original: string; dedup_group_id: string | null }>();
  const candidates = (existing.results ?? []).filter(
    (r) => r.canonical_url === canonical || r.content_hash === hash || domainOf(r.canonical_url) === domain
  );

  const decision = dedupDecision({ canonicalUrl: canonical, contentHash: hash, title: item.title }, candidates.map((r) => ({
    id: r.id,
    canonicalUrl: r.canonical_url,
    contentHash: r.content_hash,
    title: r.title_original,
    dedupGroupId: r.dedup_group_id,
  })));

  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  if (decision.isDuplicate) {
    await env.DB.prepare(
      `INSERT INTO raw_items (source_id, url, canonical_url, title_original, author_original, raw_text, language, published_at, collected_at, content_hash, dedup_group_id, duplicate_of_id, is_duplicate, processing_status, error_message, source_metadata_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,'duplicate',? ,?)`
    )
      .bind(sourceId, item.url, canonical, item.title, item.author ?? "", (item.raw_text ?? "").slice(0, 120000), "zh", item.published_at ?? null, now, hash, decision.dedupGroupId, decision.duplicateOfId, `дубликат: ${decision.reason}`, JSON.stringify(item.metadata ?? {}))
      .run();
    if (summary) summary.duplicates++;
    return false;
  }

  // Сохранение исходного HTML в R2 при наличии биндинга (раздел 12 ТЗ — object storage).
  let rawHtmlPath = "";
  if (item.raw_html) {
    try {
      if (env.STORAGE) {
        const key = `raw/${hash}.html`;
        await env.STORAGE.put(key, item.raw_html, {
          httpMetadata: { contentType: "text/html; charset=utf-8" },
        });
        rawHtmlPath = `r2://raw/${key}`;
      }
    } catch (e) {
      await logError(env, `Не удалось сохранить HTML в R2: ${String(e).slice(0, 200)}`, { sourceId, level: "warning" });
    }
  }

  const res = await env.DB.prepare(
    `INSERT INTO raw_items (source_id, url, canonical_url, title_original, author_original, raw_text, raw_html_path, language, published_at, collected_at, content_hash, dedup_group_id, is_duplicate, processing_status, source_metadata_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,? ,0,'new', ?)`
  )
    .bind(sourceId, item.url, canonical, item.title, item.author ?? "", (item.raw_text ?? "").slice(0, 120000), rawHtmlPath, "zh", item.published_at ?? null, now, hash, decision.dedupGroupId, JSON.stringify(item.metadata ?? {}))
    .run();
  const itemId = res.meta.last_row_id as number;
  await enqueue(env, "process_item", { item_id: itemId });
  return true;
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Сходство названий — используется в тестах и ручной проверке слияний. */
export { bigramSimilarity };
