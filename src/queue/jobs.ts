// Очередь задач на D1 (раздел 11 ТЗ): pending → running → completed / failed → retry.
// На бесплатном плане Workers обработка идёт батчами через POST /admin/queue/run
// (или cron-триггер); в проде с платным планом можно переключить на Cloudflare Queues.

import type { Env, JobRow } from "../types";

export type JobType =
  | "collect_source"
  | "process_item"
  | "refresh_evidence"
  | "rescore_all"
  | "rematch_all"
  | "weekly_report"
  | "monthly_report";

export async function enqueue(env: Env, jobType: JobType, payload: Record<string, unknown>, maxAttempts = 3): Promise<number> {
  const res = await env.DB.prepare("INSERT INTO jobs (job_type, payload_json, status, max_attempts) VALUES (?, ?, 'pending', ?)")
    .bind(jobType, JSON.stringify(payload), maxAttempts)
    .run();
  return res.meta.last_row_id as number;
}

export async function enqueueMany(env: Env, jobs: { type: JobType; payload: Record<string, unknown> }[]): Promise<void> {
  if (jobs.length === 0) return;
  const stmt = env.DB.prepare("INSERT INTO jobs (job_type, payload_json, status, max_attempts) VALUES (?, ?, 'pending', 3)");
  await env.DB.batch(jobs.map((j) => stmt.bind(j.type, JSON.stringify(j.payload))));
}

export async function claimJobs(env: Env, limit: number): Promise<JobRow[]> {
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  // Возврат зависших running (обрыв запроса, деплой, убитый изолят):
  // старше 10 минут → обратно в retry, чтобы очередь не заклинила.
  const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString().replace("T", " ").slice(0, 19);
  await env.DB.prepare("UPDATE jobs SET status='retry', run_after=?, updated_at=? WHERE status='running' AND updated_at < ?")
    .bind(now, now, staleBefore)
    .run();
  const pending = await env.DB.prepare(
    "SELECT * FROM jobs WHERE status IN ('pending','retry') AND run_after <= ? ORDER BY id LIMIT ?"
  )
    .bind(now, limit)
    .all<JobRow>();
  const jobs = pending.results ?? [];
  for (const job of jobs) {
    await env.DB.prepare("UPDATE jobs SET status='running', started_at=?, updated_at=? WHERE id=?").bind(now, now, job.id).run();
  }
  return jobs.map((j) => ({ ...j, status: "running" as const }));
}

export async function completeJob(env: Env, id: number): Promise<void> {
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  await env.DB.prepare("UPDATE jobs SET status='completed', finished_at=?, error_message=NULL, updated_at=? WHERE id=?").bind(now, now, id).run();
}

/** failed → retry, пока не исчерпаны попытки; затем окончательный failed. */
export async function failJob(env: Env, id: number, error: string): Promise<"retry" | "failed"> {
  const job = await env.DB.prepare("SELECT attempts, max_attempts FROM jobs WHERE id=?").bind(id).first<{ attempts: number; max_attempts: number }>();
  const attempts = (job?.attempts ?? 0) + 1;
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  const canRetry = attempts < (job?.max_attempts ?? 3);
  // Экспоненциальная задержка: 2^attempt минут.
  const backoffMinutes = Math.pow(2, attempts);
  const runAfter = new Date(Date.now() + backoffMinutes * 60_000).toISOString().replace("T", " ").slice(0, 19);
  const status = canRetry ? "retry" : "failed";
  await env.DB.prepare("UPDATE jobs SET status=?, attempts=?, run_after=?, finished_at=?, error_message=?, updated_at=? WHERE id=?")
    .bind(status, attempts, runAfter, now, error.slice(0, 2000), now, id)
    .run();
  return status;
}

export async function logError(env: Env, message: string, opts?: { sourceId?: number; jobId?: number; level?: "info" | "warning" | "error"; context?: Record<string, unknown> }): Promise<void> {
  await env.DB.prepare("INSERT INTO error_log (source_id, job_id, level, message, context_json) VALUES (?, ?, ?, ?, ?)")
    .bind(opts?.sourceId ?? null, opts?.jobId ?? null, opts?.level ?? "error", message.slice(0, 2000), JSON.stringify(opts?.context ?? {}))
    .run();
}

export async function markSourceSuccess(env: Env, sourceId: number): Promise<void> {
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  await env.DB.prepare("UPDATE sources SET last_success_at=?, status='active' WHERE id=?").bind(now, sourceId).run();
}

export async function markSourceError(env: Env, sourceId: number, message: string): Promise<void> {
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  await env.DB.prepare("UPDATE sources SET last_error_at=?, last_error_message=?, status='error' WHERE id=?")
    .bind(now, message.slice(0, 1000), sourceId)
    .run();
}
