// Этапы C–F для одной записи: извлечение → перевод → анализ → признаки спроса → скоринг → сопоставление.

import type { AnalysisResult, Env, RawItemRow } from "../types";
import { htmlToText, extractFragments, extractMetaDescription, extractTitle, selectFragmentsForLlm } from "./extract";
import { fetchSafe } from "../http/fetchSafe";
import { resolveLlmConfig, llmAvailable, chatJsonValidated, buildAnalysisMessages, buildTranslationMessages, asAnalysisResult, asTranslationResult, ANALYSIS_SCHEMA, TRANSLATION_SCHEMA } from "./llm";
import { safeJsonParse, domainOf } from "./normalize";
import { matchProductToProjects, parseProject, type ProductForMatch } from "./match";
import { logError } from "../queue/jobs";
import { recalcScoresForProduct, rematchAll } from "./scoring_db";

const MAX_EVIDENCE_FETCH = 3;

export async function processItem(env: Env, itemId: number): Promise<{ ok: boolean; message: string; productId?: number }> {
  const item = await env.DB.prepare("SELECT * FROM raw_items WHERE id=?").bind(itemId).first<RawItemRow>();
  if (!item) return { ok: false, message: `Запись #${itemId} не найдена` };
  if (item.processing_status === "completed") return { ok: true, message: "уже обработана", productId: undefined };
  await setStatus(env, itemId, "extracting");

  try {
    // --- Извлечение текста ---
    let text = item.raw_text ?? "";
    const meta = safeJsonParse<Record<string, unknown>>(item.source_metadata_json, {});
    if ((!text || text.length < 200) && !meta.fromSitemap && item.url) {
      try {
        const res = await fetchSafe(item.url);
        if (res.status === 200 && res.body) {
          text = htmlToText(res.body);
          const title2 = extractTitle(res.body);
          const desc2 = extractMetaDescription(res.body);
          await env.DB.prepare("UPDATE raw_items SET raw_text=?, title_original=CASE WHEN title_original='' THEN ? ELSE title_original END WHERE id=?")
            .bind(text.slice(0, 120000), (title2 || desc2).slice(0, 300), itemId)
            .run();
        } else {
          await logError(env, `Обработка записи #${itemId}: HTTP ${res.status} при загрузке ${item.url}`, { level: "warning" });
        }
      } catch (e) {
        await logError(env, `Обработка записи #${itemId}: не удалось загрузить страницу: ${String(e).slice(0, 300)}`, { level: "warning" });
      }
    }
    if (!text || text.length < 30) {
      text = `${item.title_original}\n${item.url}`;
    }
    const fragments = extractFragments(text);
    await setStatus(env, itemId, "analyzing");

    // --- LLM: перевод ключевых фрагментов + структурный анализ ---
    const cfg = resolveLlmConfig(env);
    const llmOn = llmAvailable(cfg);
    // Слабый контент (страница не загрузилась, остались только заголовок+ссылка)
    // в LLM не отправляем: мусор на входе — это деньги на выходе без пользы.
    const runLlm = llmOn && text.length >= 200;
    const pendingTranslations: ReturnType<typeof asTranslationResult>[] = [];
    let analysis: AnalysisResult = asAnalysisResult({
      product_name: item.title_original,
      product_name_original: item.title_original,
      category: "прочее",
      target_users: [],
      problem: fragments.description.slice(0, 400),
      solution: "",
      core_mechanic: "",
      features: fragments.features.slice(0, 5).map((f) => ({ original: f, ru: "", type: "core" })),
      pricing: fragments.pricing.slice(0, 3).map((p) => ({ plan: p.slice(0, 80), price: "", currency: "¥", period: "", notes: "" })),
      monetization_model: "unknown",
      claimed_metrics: fragments.metrics.slice(0, 3).map((m) => ({ text_original: m, text_ru: "" })),
      user_complaints: [],
      requested_features: [],
      distribution_channels: [],
      open_source: Boolean(meta.github),
      license: typeof meta.license === "string" ? meta.license : "unknown",
      adaptation_opportunities: [],
      legal_risks: [],
      uncertainties: ["Обработано без LLM — только эвристики", "Перевод функций и категория не выполнены"],
      confidence: 0.2,
      adaptation_est_days: undefined,
    });

    if (runLlm) {
      try {
        const sel = selectFragmentsForLlm(fragments);
        // Перевод значимых фрагментов (до 4 фрагментов, чтобы уложиться в лимиты).
        for (const frag of sel.slice(0, 4)) {
          try {
            const tr = await chatJsonValidated(env, cfg, buildTranslationMessages(frag.text, item.title_original), TRANSLATION_SCHEMA, { purpose: "translation" });
            pendingTranslations.push(asTranslationResult(tr.data, frag.text));
          } catch (e) {
            await logError(env, `Перевод фрагмента записи #${itemId} не удался: ${String(e).slice(0, 200)}`, { level: "warning" });
          }
        }
        const analysisRes = await chatJsonValidated(env, cfg, buildAnalysisMessages(item.title_original, sel), ANALYSIS_SCHEMA, { maxTokens: 4000, purpose: "analysis" });
        analysis = asAnalysisResult(analysisRes.data);
      } catch (e) {
        // После двух неудач — manual_review (раздел 13 ТЗ).
        await setStatus(env, itemId, "manual_review");
        await env.DB.prepare("UPDATE raw_items SET error_message=? WHERE id=?").bind(`Анализ LLM не прошёл: ${String(e).slice(0, 500)}`, itemId).run();
        await logError(env, `Анализ записи #${itemId} не прошёл, отправлена на ручную проверку: ${String(e).slice(0, 300)}`, { level: "warning" });
        return { ok: false, message: "manual_review: анализ не прошёл JSON-валидацию" };
      }
    } else {
      await setStatus(env, itemId, "manual_review");
      // Продолжаем: создаём эвристическую карточку со статусом manual_review.
      if (!llmOn) {
        await warnOnce(
          env,
          "__warnLlmOff",
          "LLM не настроен (нет секрета LLM_API_KEY или LLM_PROVIDER=none): записи обрабатываются без перевода и анализа, карточки — эвристические (manual_review). Задайте ключ DeepSeek и нажмите «Переобработать записи без LLM»."
        );
      } else {
        await warnOnce(
          env,
          "__warnWeakContent",
          `Запись #${itemId}: контент слишком короткий для LLM (страница не загрузилась или текст <200 символов) — перевод/анализ пропущены.`
        );
      }
    }

    // --- Создание/объединение карточки продукта ---
    const productId = await upsertProduct(env, item, analysis, meta);
    for (const tr of pendingTranslations) {
      await env.DB.prepare(
        "INSERT INTO translations (product_id, original, literal_translation, normalized_meaning, translation_confidence, ambiguous_terms_json) VALUES (?,?,?,?,?,?)"
      )
        .bind(productId, tr.original, tr.literal_translation, tr.normalized_meaning, tr.translation_confidence, JSON.stringify(tr.ambiguous_terms))
        .run();
    }
    await env.DB.prepare("UPDATE raw_items SET processing_status='completed', error_message=NULL WHERE id=?").bind(itemId).run();

    // --- Признаки спроса (этап F) ---
    await collectEvidence(env, productId, analysis, meta);

    // --- Скоринг ---
    await recalcScoresForProduct(env, productId);

    // --- Сопоставление с проектами пользователя ---
    // Инлайн (без очереди): rematchAll сам читает проекты и пишет matches —
    // раньше каждый элемент ставил задачу rematch_all и забивал журнал очереди.
    await env.DB.prepare("DELETE FROM matches WHERE product_id=? AND engine='heuristic'").bind(productId).run();
    await rematchAll(env, productId);

    return { ok: true, message: "обработано", productId };
  } catch (e) {
    const msg = `Обработка записи #${itemId} не удалась: ${String(e).slice(0, 800)}`;
    await env.DB.prepare("UPDATE raw_items SET processing_status='failed', error_message=? WHERE id=?").bind(msg, itemId).run();
    await logError(env, msg);
    return { ok: false, message: msg };
  }
}

async function setStatus(env: Env, itemId: number, status: string): Promise<void> {
  await env.DB.prepare("UPDATE raw_items SET processing_status=? WHERE id=?").bind(status, itemId).run();
}

/** Предупреждение один раз на изолят — чтобы журнал не забивался повторами на каждую запись. */
async function warnOnce(env: Env, key: "__warnLlmOff" | "__warnWeakContent", message: string): Promise<void> {
  const g = globalThis as typeof globalThis & { __warnLlmOff?: boolean; __warnWeakContent?: boolean };
  if (g[key]) return;
  g[key] = true;
  await logError(env, message, { level: "warning" });
}

async function upsertProduct(env: Env, item: RawItemRow, analysis: ReturnType<typeof asAnalysisResult>, meta: Record<string, unknown>): Promise<number> {
  const domain = domainOf(item.canonical_url) || domainOf(item.url);
  const nameKey = analysis.product_name_original || item.title_original;

  // Дедупликация продуктов: тот же домен + сходное название, или точно тот же canonical_url.
  const existing = await env.DB.prepare(
    "SELECT id, name_original FROM products WHERE canonical_domain = ? AND canonical_url = ? LIMIT 1"
  )
    .bind(domain, item.canonical_url)
    .first<{ id: number; name_original: string }>();
  let productId = existing?.id ?? 0;
  if (!existing) {
    const sameDomain = await env.DB.prepare(
      "SELECT id, name_original FROM products WHERE canonical_domain = ? AND status != 'rejected' LIMIT 20"
    )
      .bind(domain)
      .all<{ id: number; name_original: string }>();
    for (const p of sameDomain.results ?? []) {
      if (similarityName(p.name_original, nameKey) > 0.75) {
        productId = p.id;
        break;
      }
    }
  }

  const json = (v: unknown) => JSON.stringify(v);
  if (productId) {
    await env.DB.prepare(
      `UPDATE products SET
        name_ru = CASE WHEN name_ru = '' OR name_ru IS NULL THEN ? ELSE name_ru END,
        category = CASE WHEN category = '' OR category = 'прочее' THEN ? ELSE category END,
        problem = CASE WHEN problem = '' THEN ? ELSE problem END,
        solution = CASE WHEN solution = '' THEN ? ELSE solution END,
        core_mechanic = CASE WHEN core_mechanic = '' THEN ? ELSE core_mechanic END,
        target_users_json = CASE WHEN target_users_json = '[]' THEN ? ELSE target_users_json END,
        pricing_json = CASE WHEN pricing_json = '[]' THEN ? ELSE pricing_json END,
        monetization_model = CASE WHEN monetization_model = 'unknown' THEN ? ELSE monetization_model END,
        claimed_metrics_json = CASE WHEN claimed_metrics_json = '[]' THEN ? ELSE claimed_metrics_json END,
        complaints_json = CASE WHEN complaints_json = '[]' THEN ? ELSE complaints_json END,
        requested_features_json = CASE WHEN requested_features_json = '[]' THEN ? ELSE requested_features_json END,
        distribution_channels_json = CASE WHEN distribution_channels_json = '[]' THEN ? ELSE distribution_channels_json END,
        open_source = CASE WHEN ? = 1 THEN 1 ELSE open_source END,
        license = CASE WHEN license = 'unknown' AND ? != 'unknown' THEN ? ELSE license END,
        confidence = MAX(confidence, ?),
        updated_at = datetime('now')
      WHERE id = ?`
    )
      .bind(
        analysis.product_name, analysis.category, analysis.problem, analysis.solution, analysis.core_mechanic,
        json(analysis.target_users), json(analysis.pricing), analysis.monetization_model,
        json(analysis.claimed_metrics), json(analysis.user_complaints), json(analysis.requested_features),
        json(analysis.distribution_channels), analysis.open_source ? 1 : 0, analysis.license, analysis.license,
        analysis.confidence, productId
      )
      .run();
    await env.DB.prepare("INSERT INTO product_sources (product_id, raw_item_id, url, title) VALUES (?,?,?,?)")
      .bind(productId, item.id, item.canonical_url, item.title_original)
      .run();
  } else {
    const res = await env.DB.prepare(
      `INSERT INTO products (name_original, name_ru, canonical_domain, canonical_url, category, problem, solution, core_mechanic,
        target_users_json, pricing_json, monetization_model, claimed_metrics_json, complaints_json, requested_features_json,
        distribution_channels_json, adaptation_opportunities_json, legal_risks_json, uncertainties_json,
        open_source, license, confidence, status, source_item_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        nameKey.slice(0, 300), analysis.product_name, domain, item.canonical_url, analysis.category,
        analysis.problem, analysis.solution, analysis.core_mechanic,
        json(analysis.target_users), json(analysis.pricing), analysis.monetization_model,
        json(analysis.claimed_metrics), json(analysis.user_complaints), json(analysis.requested_features),
        json(analysis.distribution_channels), json(analysis.adaptation_opportunities), json(analysis.legal_risks),
        json(analysis.uncertainties), analysis.open_source ? 1 : 0, analysis.license, analysis.confidence,
        "manual_review", item.id
      )
      .run();
    productId = res.meta.last_row_id as number;
    await env.DB.prepare("INSERT INTO product_sources (product_id, raw_item_id, url, title) VALUES (?,?,?,?)")
      .bind(productId, item.id, item.canonical_url, item.title_original)
      .run();
    for (const f of analysis.features) {
      await env.DB.prepare("INSERT INTO product_features (product_id, feature_original, feature_ru, feature_type, source_item_id, confidence) VALUES (?,?,?,?,?,?)")
        .bind(productId, f.original, f.ru || f.original, f.type, item.id, analysis.confidence)
        .run();
    }
    // Эвристический fallback: функции из фрагментов, если LLM не дал функций.
    if (analysis.features.length === 0) {
      for (const f of extractFragments(item.raw_text ?? "").features.slice(0, 5)) {
        await env.DB.prepare("INSERT INTO product_features (product_id, feature_original, feature_ru, feature_type, source_item_id, confidence) VALUES (?,?,?,?,?,?)")
          .bind(productId, f, "", "core", item.id, 0.3)
          .run();
      }
    }
  }
  return productId;
}

function similarityName(a: string, b: string): number {
  if (!a || !b) return 0;
  const A = new Set(a.toLowerCase());
  const B = new Set(b.toLowerCase());
  let inter = 0;
  for (const c of A) if (B.has(c)) inter++;
  const grams = (s: string) => { const out = new Set<string>(); for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2)); return out; };
  const ga = grams(a.toLowerCase());
  const gb = grams(b.toLowerCase());
  let gi = 0;
  for (const g of ga) if (gb.has(g)) gi++;
  return Math.max(A.size && B.size ? inter / Math.min(A.size, B.size) : 0, ga.size && gb.size ? gi / Math.min(ga.size, gb.size) : 0);
}

// --- Этап F: признаки спроса ---

export async function collectEvidence(env: Env, productId: number, analysis: ReturnType<typeof asAnalysisResult>, meta: Record<string, unknown>): Promise<void> {
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  const add = async (type: string, metric: string, value: string, unit: string, sourceUrl: string, reliability: number, notes = "") => {
    await env.DB.prepare(
      "INSERT INTO evidence (product_id, evidence_type, metric, value, unit, source_url, observed_at, reliability, notes) VALUES (?,?,?,?,?,?,?,?,?)"
    )
      .bind(productId, type, metric, value, unit, sourceUrl, now, reliability, notes)
      .run();
  };

  for (const m of analysis.claimed_metrics.slice(0, 5)) {
    await add("revenue_claim", "заявление автора", m.text_ru || m.text_original, "", m.source_url ?? "", 0.3, `Оригинал: ${m.text_original.slice(0, 200)}. Заявление, не подтверждено независимым источником.`);
  }
  if (analysis.pricing.length > 0) {
    await add("pricing", "наличие тарифов", `${analysis.pricing.length} тариф(ов)`, "", "", 0.8);
  }
  if (typeof meta.stars === "number") {
    await add("stars", "GitHub stars", String(meta.stars), "stars", String(meta.githubUrl ?? ""), 0.95, "Данные GitHub API на момент сбора");
    if (typeof meta.forks === "number") await add("forks", "GitHub forks", String(meta.forks), "forks", "", 0.95);
    await add("activity", "последнее обновление", String(meta.pushedAt ?? ""), "", "", 0.9);
  }
  if (typeof meta.reviewsCount === "number") {
    await add("reviews", "отзывы", String(meta.reviewsCount), "шт.", "", 0.7);
  }

  // GitHub-метрики для продуктов со ссылкой на репозиторий.
  const ghUrl = analysis.distribution_channels.find((c) => c.includes("github.com")) ?? "";
  const productRow = await env.DB.prepare("SELECT canonical_url FROM products WHERE id=?").bind(productId).first<{ canonical_url: string }>();
  const ghCandidate = ghUrl || (productRow?.canonical_url.includes("github.com") ? productRow.canonical_url : "");
  if (ghCandidate) {
    const repoPath = ghCandidate.replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
    if (repoPath && repoPath.includes("/")) {
      const stargazers = await fetchGithubRepo(env, repoPath);
      if (stargazers) {
        await add("stars", "GitHub stars", String(stargazers.stargazers_count), "stars", `https://github.com/${repoPath}`, 0.95);
        await add("activity", "последний push", stargazers.pushed_at ?? "", "", `https://github.com/${repoPath}`, 0.95);
        if (stargazers.license?.spdx_id && stargazers.license.spdx_id !== "NOASSERTION") {
          await env.DB.prepare("UPDATE products SET open_source=1, license=? WHERE id=? AND license='unknown'").bind(stargazers.license.spdx_id, productId).run();
        }
      }
    }
  }
}

async function fetchGithubRepo(env: Env, repoPath: string): Promise<{ stargazers_count?: number; forks_count?: number; pushed_at?: string; license?: { spdx_id?: string } | null } | null> {
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(`https://api.github.com/repos/${repoPath}`, { headers, signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return (await res.json()) as { stargazers_count?: number; pushed_at?: string; license?: { spdx_id?: string } | null };
  } catch {
    return null;
  }
}

export { MAX_EVIDENCE_FETCH };
