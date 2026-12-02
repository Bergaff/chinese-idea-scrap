// Исполнитель очереди: выполняет батч задач. Одна ошибка не останавливает остальные задачи.

import type { Env, JobRow } from "../types";
import { claimJobs, completeJob, failJob, enqueue, logError } from "./jobs";
import { collectSource, insertRawItem } from "../pipeline/collect";
import { processItem } from "../pipeline/process";
import { recalcAllScores, rematchAll, refreshEvidenceForProduct } from "../pipeline/scoring_db";
import { generateWeeklyReport } from "../report/weekly";
import { generateMonthlyReport } from "../report/monthly";
import { safeJsonParse } from "../pipeline/normalize";
import { fetchSafe } from "../http/fetchSafe";
import { htmlToText } from "../pipeline/extract";

export interface RunSummary {
  processed: number;
  completed: number;
  retried: number;
  failed: number;
  details: string[];
}

export async function runJob(env: Env, job: JobRow): Promise<void> {
  const payload = safeJsonParse<Record<string, unknown>>(job.payload_json, {});
  switch (job.job_type) {
    case "collect_source": {
      const summary = await collectSource(env, Number(payload.source_id));
      if (summary.errors.length > 0 && summary.inserted === 0 && summary.fetched === 0) {
        throw new Error(summary.errors.join(" | ").slice(0, 800));
      }
      break;
    }
    case "process_item": {
      const r = await processItem(env, Number(payload.item_id));
      if (!r.ok && r.message.startsWith("manual_review")) {
        // manual_review — терминальный статус по разделу 13: задача выполнена, карточка ждёт человека.
        break;
      }
      if (!r.ok) throw new Error(r.message);
      break;
    }
    case "rescore_all": {
      await recalcAllScores(env);
      break;
    }
    case "rematch_all": {
      await rematchAll(env, payload.product_id != null ? Number(payload.product_id) : undefined);
      break;
    }
    case "refresh_evidence": {
      await refreshEvidenceForProduct(env, Number(payload.product_id));
      break;
    }
    case "weekly_report": {
      await generateWeeklyReport(env);
      break;
    }
    case "monthly_report": {
      await generateMonthlyReport(env);
      break;
    }
    default:
      throw new Error(`Неизвестный тип задачи: ${job.job_type}`);
  }
}

/** Выполнить до `max` задач. Ошибка одной задачи не влияет на остальные (раздел 15 ТЗ). */
export async function runQueueBatch(env: Env, max = 10): Promise<RunSummary> {
  const jobs = await claimJobs(env, max);
  const summary: RunSummary = { processed: jobs.length, completed: 0, retried: 0, failed: 0, details: [] };
  for (const job of jobs) {
    try {
      await runJob(env, job);
      await completeJob(env, job.id);
      summary.completed++;
      summary.details.push(`#${job.id} ${job.job_type} — выполнено`);
    } catch (e) {
      const msg = String(e).slice(0, 800);
      const status = await failJob(env, job.id, msg);
      await logError(env, `Задача #${job.id} (${job.job_type}) не выполнена: ${msg}`);
      if (status === "retry") summary.retried++;
      else summary.failed++;
      summary.details.push(`#${job.id} ${job.job_type} — ${status === "retry" ? "повтор позже" : "окончательная ошибка"}: ${msg.slice(0, 200)}`);
    }
  }
  return summary;
}

/** Отработать очередь циклом: до `maxJobs` задач с ограничением по времени
 * (защита от обрыва запроса; зависшие running вернёт claimJobs). */
export async function drainQueue(env: Env, maxJobs = 200, wallBudgetMs = 30_000): Promise<RunSummary> {
  const total: RunSummary = { processed: 0, completed: 0, retried: 0, failed: 0, details: [] };
  const deadline = Date.now() + wallBudgetMs;
  while (total.processed < maxJobs && Date.now() < deadline) {
    const s = await runQueueBatch(env, Math.min(10, maxJobs - total.processed));
    total.processed += s.processed;
    total.completed += s.completed;
    total.retried += s.retried;
    total.failed += s.failed;
    total.details.push(...s.details);
    if (s.processed === 0) break;
  }
  return total;
}

/** Добавить URL вручную (раздел 11 ТЗ «ручные операции»). Записывает запись и ставит в очередь. */
export async function addManualUrl(
  env: Env,
  url: string,
  opts?: { title?: string; text?: string; sourceId?: number | null }
): Promise<{ ok: boolean; itemId?: number; error?: string }> {
  let sourceId = opts?.sourceId ?? null;
  if (sourceId == null) {
    const s = await env.DB.prepare("SELECT id FROM sources WHERE adapter_name='manual' LIMIT 1").first<{ id: number }>();
    sourceId = s?.id ?? null;
    if (sourceId == null) {
      const created = await env.DB.prepare("INSERT INTO sources (name, source_type, base_url, adapter_name, status, crawl_frequency) VALUES ('Ручной ввод URL','manual','—','manual','active','manual')").run();
      sourceId = created.meta.last_row_id as number;
    }
  }
  let title = opts?.title ?? "";
  let text = opts?.text ?? "";
  if (!text) {
    // Загрузка страницы с проверкой внешнего URL, таймаутом и лимитом размера.
    try {
      const res = await fetchSafe(url);
      if (res.status !== 200) return { ok: false, error: `HTTP ${res.status} при загрузке страницы` };
      text = htmlToText(res.body).slice(0, 120000);
      title = title || res.finalUrl;
    } catch (e) {
      return { ok: false, error: String(e).slice(0, 300) };
    }
  }
  const inserted = await insertRawItem(env, sourceId!, { url, title, raw_text: text }, undefined);
  return { ok: inserted, error: inserted ? undefined : "URL отклонён как дубликат существующей записи" };
}
