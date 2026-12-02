// Пересчёт оценок и сопоставление на уровне БД. Детерминирован и воспроизводим (раздел 7 ТЗ).

import type { Env } from "../types";
import { safeJsonParse } from "./normalize";
import { deriveSubScores, computeOverall, DEFAULT_WEIGHTS, scoreVersionOf, type ScoreInput } from "./score";
import { matchProductToProjects, parseProject, type ProductForMatch } from "./match";

export async function getWeights(env: Env): Promise<{ weights: typeof DEFAULT_WEIGHTS; version: string }> {
  const rowW = await env.DB.prepare("SELECT value FROM settings WHERE key='scoring_weights'").first<{ value: string }>();
  const rowV = await env.DB.prepare("SELECT value FROM settings WHERE key='score_version'").first<{ value: string }>();
  const weights = rowW ? { ...DEFAULT_WEIGHTS, ...safeJsonParse(rowW.value, DEFAULT_WEIGHTS) } : DEFAULT_WEIGHTS;
  return { weights, version: rowV?.value ?? scoreVersionOf(weights) };
}

export interface ProductScoreContext {
  monetizationModel: string;
  coreMechanic: string;
  category: string;
  adaptationEstDays: number | null;
  manualOverride: Partial<Record<"demand" | "monetization" | "adaptation" | "novelty" | "evidence", number>> | null;
}

/** Пересчитать пять оценок + overall для продукта и сохранить с версией формулы. */
export async function recalcScoresForProduct(env: Env, productId: number, ctx?: Partial<ProductScoreContext>): Promise<void> {
  const product = await env.DB.prepare("SELECT * FROM products WHERE id=?").bind(productId).first<{
    id: number; monetization_model: string; core_mechanic: string; category: string; canonical_url: string;
  }>();
  if (!product) return;

  const evidenceRows = await env.DB.prepare("SELECT evidence_type, reliability, observed_at, metric, value FROM evidence WHERE product_id=?").bind(productId).all<{ evidence_type: string; reliability: number; observed_at: string; metric: string; value: string }>();
  const sourcesCount = await env.DB.prepare("SELECT COUNT(DISTINCT url) AS c FROM product_sources WHERE product_id=?").bind(productId).first<{ c: number }>();
  const overrideRow = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(`score_override_${productId}`).first<{ value: string }>();
  const manualOverride = overrideRow ? safeJsonParse<Partial<Record<string, number>>>(overrideRow.value, {}) : {};

  const rows = evidenceRows.results ?? [];
  const stars = rows.filter((r) => r.evidence_type === "stars").map((r) => Number(r.value)).find((v) => Number.isFinite(v)) ?? null;
  const reviewsCount = rows.filter((r) => r.evidence_type === "reviews").reduce((s, r) => s + (Number(r.value) || 0), 0);
  const claimedRevenue = rows.filter((r) => r.evidence_type === "revenue_claim").length;

  const input: ScoreInput = {
    independentSources: Math.max(sourcesCount?.c ?? 0, rows.length > 0 ? 1 : 0),
    hasPricing: rows.some((r) => r.evidence_type === "pricing"),
    monetizationModel: ctx?.monetizationModel ?? product.monetization_model,
    paidUsersEvidence: rows.filter((r) => r.evidence_type === "purchases" || (r.evidence_type === "reviews" && r.reliability >= 0.7)).length,
    recurringRevenueEvidence: rows.filter((r) => r.evidence_type === "revenue_claim" && r.reliability >= 0.7).length,
    reviewsCount,
    stars,
    installs: rows.filter((r) => r.evidence_type === "installs").map((r) => Number(r.value)).find((v) => Number.isFinite(v)) ?? null,
    trafficMonthly: rows.filter((r) => r.evidence_type === "traffic").map((r) => Number(r.value)).find((v) => Number.isFinite(v)) ?? null,
    freshSignals: rows.filter((r) => Date.now() - Date.parse(r.observed_at.replace(" ", "T") + "Z") < 60 * 86400_000).length,
    isExtensionOrModule: /расширени|плагин|модуль|extension|插件/i.test(product.category + " " + product.core_mechanic),
    adaptationEstDays: ctx?.adaptationEstDays ?? null,
    distinctMechanic: product.core_mechanic.length > 10,
    viralMechanic: /приглашени|分享|邀请|вирусн|сетев(ой|ая) эффект|шеринг/i.test(product.core_mechanic),
    evidenceRows: rows,
    claimedRevenueUnverified: claimedRevenue > 0,
  };
  const { weights } = await getWeights(env);
  const sub = deriveSubScores(input, weights);
  // Ручные переопределения владельца (раздел 11 ТЗ: изменить оценку).
  for (const key of ["demand", "monetization", "adaptation", "novelty", "evidence"] as const) {
    const v = manualOverride[key];
    if (typeof v === "number") sub[key] = Math.max(0, Math.min(5, v));
    sub.explanations[key] = `${sub.explanations[key]}${typeof v === "number" ? ` [владелец вручную установил ${v}]` : ""}`;
  }
  const overall = computeOverall(sub, weights);

  const existing = await env.DB.prepare("SELECT product_id FROM scores WHERE product_id=?").bind(productId).first();
  if (existing) {
    await env.DB.prepare(
      `UPDATE scores SET demand_score=?, monetization_score=?, adaptation_score=?, novelty_score=?, evidence_score=?, overall_score=?, score_version=?, explanations_json=?, calculated_at=datetime('now') WHERE product_id=?`
    )
      .bind(sub.demand, sub.monetization, sub.adaptation, sub.novelty, sub.evidence, overall, scoreVersionOf(weights), JSON.stringify(sub.explanations), productId)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO scores (product_id, demand_score, monetization_score, adaptation_score, novelty_score, evidence_score, overall_score, score_version, explanations_json) VALUES (?,?,?,?,?,?,?,?,?)`
    )
      .bind(productId, sub.demand, sub.monetization, sub.adaptation, sub.novelty, sub.evidence, overall, scoreVersionOf(weights), JSON.stringify(sub.explanations))
      .run();
  }
}

export async function recalcAllScores(env: Env): Promise<number> {
  const ids = await env.DB.prepare("SELECT id FROM products WHERE status != 'rejected'").all<{ id: number }>();
  let n = 0;
  for (const { id } of ids.results ?? []) {
    await recalcScoresForProduct(env, id);
    n++;
  }
  return n;
}

/** Сопоставление всех продуктов с проектами пользователя (этап 8 ТЗ). */
export async function rematchAll(env: Env, onlyProductId?: number): Promise<number> {
  const projects = await env.DB.prepare("SELECT * FROM user_projects").all<Record<string, string | number>>();
  const parsedProjects = (projects.results ?? []).map((p) => parseProject(p as never));
  if (parsedProjects.length === 0) return 0;

  const where = onlyProductId ? "WHERE id=?" : "WHERE status != 'rejected'";
  const products = await env.DB.prepare(
    `SELECT p.id, p.name_ru, p.category, p.core_mechanic, p.problem, p.target_users_json,
            COALESCE(s.adaptation_score, 0) AS adaptation_score
     FROM products p LEFT JOIN scores s ON s.product_id = p.id ${where}`
  )
    .bind(...(onlyProductId ? [onlyProductId] : []))
    .all<{ id: number; name_ru: string; category: string; core_mechanic: string; problem: string; target_users_json: string; adaptation_score: number }>();

  let n = 0;
  for (const p of products.results ?? []) {
    const features = await env.DB.prepare("SELECT feature_ru, feature_type FROM product_features WHERE product_id=? AND feature_type='core'").bind(p.id).all<{ feature_ru: string; feature_type: string }>();
    const product: ProductForMatch = {
      id: p.id,
      nameRu: p.name_ru,
      category: p.category,
      targetUsers: safeJsonParse<string[]>(p.target_users_json, []),
      features: (features.results ?? []).map((f) => ({ featureRu: f.feature_ru, featureType: f.feature_type })),
      coreMechanic: p.core_mechanic,
      problem: p.problem,
      adaptationScore: p.adaptation_score,
    };
    const result = matchProductToProjects(product, parsedProjects);
    if (result.match_type === "none") continue;
    const existing = await env.DB.prepare("SELECT id FROM matches WHERE product_id=? AND user_project_id=? AND engine='heuristic'")
      .bind(p.id, result.user_project_id)
      .first<{ id: number }>();
    if (existing) {
      await env.DB.prepare(
        "UPDATE matches SET match_type=?, reason=?, recommended_feature=?, estimated_effort=?, match_score=?, confidence=? WHERE id=?"
      )
        .bind(result.match_type, result.reason, result.recommended_feature, result.estimated_effort, result.match_score, result.confidence, existing.id)
        .run();
    } else {
      await env.DB.prepare(
        "INSERT INTO matches (product_id, user_project_id, match_type, reason, recommended_feature, estimated_effort, match_score, confidence, engine) VALUES (?,?,?,?,?,?,?,?, 'heuristic')"
      )
        .bind(p.id, result.user_project_id, result.match_type, result.reason, result.recommended_feature, result.estimated_effort, result.match_score, result.confidence)
        .run();
    }
    n++;
  }
  return n;
}

/** Повторная проверка публичных метрик (еженедельная обработка, раздел 11 ТЗ). */
export async function refreshEvidenceForProduct(env: Env, productId: number): Promise<void> {
  const product = await env.DB.prepare("SELECT canonical_url FROM products WHERE id=?").bind(productId).first<{ canonical_url: string }>();
  if (!product?.canonical_url.includes("github.com")) return;
  const repoPath = product.canonical_url.replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
  if (!repoPath.includes("/")) return;
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(`https://api.github.com/repos/${repoPath}`, { headers, signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return;
    const repo = (await res.json()) as { stargazers_count?: number; forks_count?: number; pushed_at?: string };
    const old = await env.DB.prepare("SELECT value, observed_at FROM evidence WHERE product_id=? AND evidence_type='stars' ORDER BY observed_at DESC LIMIT 1").bind(productId).first<{ value: string; observed_at: string }>();
    if (old && repo.stargazers_count != null && Number(old.value) === repo.stargazers_count) {
      await env.DB.prepare("UPDATE evidence SET observed_at=? WHERE product_id=? AND evidence_type='stars'").bind(now, productId).run();
    } else if (repo.stargazers_count != null) {
      await env.DB.prepare("INSERT INTO evidence (product_id, evidence_type, metric, value, unit, source_url, observed_at, reliability, notes) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(productId, "stars", "GitHub stars", String(repo.stargazers_count), "stars", product.canonical_url, now, 0.95, `Динамика: было ${old?.value ?? "—"}, стало ${repo.stargazers_count}`)
        .run();
    }
  } catch {
    // Ошибка одной проверки не останавливает обработку (раздел 15 ТЗ).
  }
}
