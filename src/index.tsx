// Точка входа: HTTP-панель (Hono) + cron-планировщик (разделы 9–12 ТЗ).

import { Hono } from "hono";
import type { Env } from "./types";
import { authEnabled, createSession, destroySession } from "./auth";
import { enqueue, enqueueMany, logError } from "./queue/jobs";
import { runQueueBatch, drainQueue, addManualUrl } from "./queue/runner";
import { recalcAllScores, rematchAll, refreshEvidenceForProduct } from "./pipeline/scoring_db";
import { generateWeeklyReport, gatherStats } from "./report/weekly";
import { generateMonthlyReport } from "./report/monthly";
import { getUsageTotals, listRecentUsage, getLlmPrices, setLlmPrices } from "./pipeline/usage";
import { bubbleChart, barChart, donutChart, lineChart, flowChart, chainsFromRows } from "./ui/charts";
import { productToCard, productsToCsv, productsToMarkdown, productToMarkdown, reportHtmlToMarkdown } from "./export/exporters";
import { safeJsonParse } from "./pipeline/normalize";
import { resolveLlmConfig, llmAvailable } from "./pipeline/llm";
import type { ProductRow, ScoresRow, UserProjectRow } from "./types";
import { DashboardPage } from "./ui/pages/dashboard";
import { ProductsListPage, ProductCardPage } from "./ui/pages/products";
import { ProjectsPage, SourcesPage, InsightsPage, ReportsPage, JobsPage, LoginPage, AddUrlPage } from "./ui/pages/misc";
import schemaFullSql from "../db/schema-full.sql";
import sourcesSeedSql from "../db/sources-seed.sql";

type AppEnv = { Bindings: Env; Variables: { authWarning?: boolean } };
const app = new Hono<AppEnv>();

// ---------- Автоустановка схемы (деплой без ручных SQL в консоли) ----------
// Один раз на изолят: если таблиц нет — накатываем DDL (IF NOT EXISTS),
// затем при пустом реестре — 26 источников. Ручной путь: db/schema-full.sql
// и db/sources-seed.sql в D1 SQL Console.
async function ensureDatabase(db: D1Database): Promise<void> {
  const g = globalThis as typeof globalThis & { __chineseIdeaDbReady?: boolean };
  if (g.__chineseIdeaDbReady) return;
  try {
    // Ловим и полное отсутствие схемы, и частичное (например, только sources).
    await db.prepare("SELECT id FROM llm_usage LIMIT 1").first();
    await db.prepare("SELECT id FROM sources LIMIT 1").first();
  } catch {
    try {
      await db.exec(schemaFullSql); // IF NOT EXISTS — долечивает частичное состояние
    } catch (err) {
      console.error("[ensureDatabase] schema exec failed:", err);
      throw err;
    }
  }
  const sources = await db.prepare("SELECT COUNT(*) c FROM sources").first<{ c: number }>();
  if ((sources?.c ?? 0) === 0) {
    try {
      await db.exec(sourcesSeedSql);
    } catch (err) {
      console.error("[ensureDatabase] sources exec failed:", err);
      throw err;
    }
  }
  g.__chineseIdeaDbReady = true;
}

app.use("*", async (c, next) => {
  try {
    await ensureDatabase(c.env.DB);
  } catch (err) {
    // Страницы не блокируем — их собственные ошибки честнее.
    console.error("[ensureDatabase] skipped:", err);
  }
  await next();
});

/** Глобальная пауза автосбора: новые идеи не приходят, пока включена. */
async function isCollectionPaused(db: D1Database): Promise<boolean> {
  const row = await db.prepare("SELECT value FROM settings WHERE key='collection_paused'").first<{ value: string }>();
  return row?.value === "1";
}

// ---------- Auth ----------
app.use("*", async (c, next) => {
  const path = c.req.path;
  if (path === "/login" || path.startsWith("/static")) return next();
  if (!authEnabled(c)) {
    c.set("authWarning", true);
    return next();
  }
  const { sessionValid } = await import("./auth");
  if (await sessionValid(c)) return next();
  return c.redirect("/login");
});

const warn = (c: { get: (k: string) => unknown }) => Boolean(c.get("authWarning"));

// ---------- Главная ----------
app.get("/", async (c) => {
  const db = c.env.DB;
  const counts = {
    products: (await db.prepare("SELECT COUNT(*) c FROM products WHERE status != 'rejected'").first<{ c: number }>())?.c ?? 0,
    newThisWeek: (await db.prepare("SELECT COUNT(*) c FROM products WHERE created_at > datetime('now','-7 days')").first<{ c: number }>())?.c ?? 0,
    pendingItems: (await db.prepare("SELECT COUNT(*) c FROM raw_items WHERE processing_status IN ('new','queued','extracting','analyzing')").first<{ c: number }>())?.c ?? 0,
    pendingJobs: (await db.prepare("SELECT COUNT(*) c FROM jobs WHERE status IN ('pending','retry')").first<{ c: number }>())?.c ?? 0,
    failedJobs: (await db.prepare("SELECT COUNT(*) c FROM jobs WHERE status='failed'").first<{ c: number }>())?.c ?? 0,
    sourceErrors: (await db.prepare("SELECT COUNT(*) c FROM sources WHERE status='error'").first<{ c: number }>())?.c ?? 0,
    sources: (await db.prepare("SELECT COUNT(*) c FROM sources").first<{ c: number }>())?.c ?? 0,
    activeSources: (await db.prepare("SELECT COUNT(*) c FROM sources WHERE status='active'").first<{ c: number }>())?.c ?? 0,
    llmSpendUsd:
      (await db.prepare("SELECT COALESCE(SUM(cost_usd),0) c FROM llm_usage WHERE created_at > datetime('now','-30 days')").first<{ c: number }>())?.c ?? 0,
  };
  const mapProduct = (raw: unknown) => {
    const r = raw as Record<string, unknown>;
    return {
    id: Number(r.id),
    name_original: String(r.name_original),
    name_ru: String(r.name_ru ?? ""),
    category: String(r.category ?? ""),
    overall: Number(r.overall_score ?? 0),
    demand: Number(r.demand_score ?? 0),
    adaptation: Number(r.adaptation_score ?? 0),
    status: String(r.status ?? "new"),
    };
  };
  const newProducts = (await db.prepare(
    `SELECT p.id, p.name_original, p.name_ru, p.category, p.status, s.overall_score, s.demand_score, s.adaptation_score
     FROM products p LEFT JOIN scores s ON s.product_id=p.id WHERE p.status != 'rejected' ORDER BY p.created_at DESC LIMIT 8`
  ).all()).results ?? [];
  const topProducts = (await db.prepare(
    `SELECT p.id, p.name_original, p.name_ru, p.category, p.status, s.overall_score, s.demand_score, s.adaptation_score
     FROM products p JOIN scores s ON s.product_id=p.id WHERE p.status != 'rejected' ORDER BY s.overall_score DESC LIMIT 8`
  ).all()).results ?? [];
  const bestMatches = (await db.prepare(
    `SELECT m.id, m.reason, m.recommended_feature, m.estimated_effort, m.match_score,
            up.name AS project, p.name_ru AS product, p.id AS pid
     FROM matches m JOIN user_projects up ON up.id=m.user_project_id JOIN products p ON p.id=m.product_id
     WHERE m.review_status != 'rejected' ORDER BY m.match_score DESC LIMIT 8`
  ).all()).results ?? [];
  const categoryWeek = (await db.prepare(
    `SELECT category label, COUNT(*) value FROM products WHERE created_at > datetime('now','-7 days') AND category != '' GROUP BY category ORDER BY value DESC LIMIT 8`
  ).all()).results ?? [];
  const cfg = resolveLlmConfig(c.env);
  const llmState = llmAvailable(cfg) ? `включён (${cfg.provider}, ${cfg.model})` : "отключён (эвристический режим, карточки помечаются manual_review)";

  return c.render(
    <DashboardPage
      counts={counts}
      newProducts={(newProducts as unknown[]).map(mapProduct)}
      topProducts={(topProducts as unknown[]).map(mapProduct)}
      bestMatches={(bestMatches as unknown[]).map((m) => {
        const r = m as Record<string, unknown>;
        return {
          id: Number(r.pid),
          product: String(r.product ?? ""),
          project: String(r.project ?? ""),
          recommended: String(r.recommended_feature ?? ""),
          reason: String(r.reason ?? ""),
          effort: String(r.estimated_effort ?? ""),
          score: Number(r.match_score ?? 0),
        };
      })}
      categoryWeek={categoryWeek.map((r) => ({ label: String((r as Record<string, unknown>).label), value: Number((r as Record<string, unknown>).value) }))}
      llmState={llmState}
      authWarning={warn(c)}
    />
  );
});

// ---------- Список продуктов ----------
app.get("/products", async (c) => {
  const f = c.req.query();
  const where: string[] = ["p.status != 'rejected'"];
  const bind: unknown[] = [];
  if (f.category) { where.push("p.category = ?"); bind.push(f.category); }
  if (f.source) {
    where.push("EXISTS (SELECT 1 FROM product_sources ps JOIN raw_items ri ON ri.id = ps.raw_item_id WHERE ps.product_id = p.id AND ri.source_id = ?)");
    bind.push(Number(f.source));
  }
  if (f.from) { where.push("p.created_at >= ?"); bind.push(f.from); }
  if (f.min_overall) { where.push("s.overall_score >= ?"); bind.push(Number(f.min_overall)); }
  if (f.min_demand) { where.push("s.demand_score >= ?"); bind.push(Number(f.min_demand)); }
  if (f.min_adaptation) { where.push("s.adaptation_score >= ?"); bind.push(Number(f.min_adaptation)); }
  if (f.has_price === "1") where.push("p.pricing_json != '[]'");
  if (f.open_source === "1") where.push("p.open_source = 1");
  if (f.has_reviews === "1") where.push("EXISTS (SELECT 1 FROM evidence e WHERE e.product_id = p.id AND e.evidence_type = 'reviews' AND e.reliability >= 0.6)");
  const orderBy =
    f.sort === "demand" ? "s.demand_score DESC"
    : f.sort === "adaptation" ? "s.adaptation_score DESC"
    : f.sort === "fresh" ? "p.created_at DESC"
    : f.sort === "sources" ? "sources_count DESC"
    : "s.overall_score DESC";
  const rows = (
    await c.env.DB.prepare(
      `SELECT p.id, p.name_original, p.name_ru, p.category, p.monetization_model, p.open_source, p.status, p.created_at,
              s.overall_score, s.demand_score, s.adaptation_score,
              (SELECT COUNT(*) FROM product_sources ps WHERE ps.product_id = p.id) AS sources_count
       FROM products p LEFT JOIN scores s ON s.product_id = p.id
       WHERE ${where.join(" AND ")}
       ORDER BY ${orderBy} LIMIT 300`
    )
      .bind(...bind)
      .all()
  ).results ?? [];
  const categories = (await c.env.DB.prepare("SELECT DISTINCT category FROM products WHERE category != '' ORDER BY category").all()).results ?? [];
  const sources = (await c.env.DB.prepare("SELECT id, name FROM sources ORDER BY name").all()).results ?? [];
  return c.render(
    <ProductsListPage
      products={rows.map((r) => {
        const x = r as Record<string, unknown>;
        return {
          id: Number(x.id),
          name_original: String(x.name_original),
          name_ru: String(x.name_ru ?? ""),
          category: String(x.category ?? ""),
          monetization_model: String(x.monetization_model ?? ""),
          open_source: Number(x.open_source ?? 0),
          status: String(x.status ?? ""),
          overall: x.overall_score == null ? null : Number(x.overall_score),
          demand: x.demand_score == null ? null : Number(x.demand_score),
          adaptation: x.adaptation_score == null ? null : Number(x.adaptation_score),
          sources: Number(x.sources_count ?? 0),
          created_at: String(x.created_at ?? ""),
        };
      })}
      filters={f}
      categories={categories.map((r) => String((r as Record<string, unknown>).category))}
      sources={sources.map((r) => ({ id: Number((r as Record<string, unknown>).id), name: String((r as Record<string, unknown>).name) }))}
      authWarning={warn(c)}
    />
  );
});

// ---------- Карточка продукта ----------
app.get("/products/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const product = await db.prepare("SELECT * FROM products WHERE id=?").bind(id).first<ProductRow>();
  if (!product) return c.notFound();
  const scores = await db.prepare("SELECT * FROM scores WHERE product_id=?").bind(id).first<ScoresRow>();
  const features = (await db.prepare("SELECT feature_original, feature_ru, feature_type, confidence FROM product_features WHERE product_id=? ORDER BY id").bind(id).all()).results ?? [];
  const translations = (await db.prepare("SELECT id, original, literal_translation, normalized_meaning, translation_confidence, ambiguous_terms_json FROM translations WHERE product_id=? ORDER BY id").bind(id).all()).results ?? [];
  const evidence = (await db.prepare("SELECT evidence_type, metric, value, unit, source_url, observed_at, reliability, notes FROM evidence WHERE product_id=? ORDER BY reliability DESC").bind(id).all()).results ?? [];
  const matches = (await db.prepare(
    `SELECT m.*, up.name AS project FROM matches m JOIN user_projects up ON up.id=m.user_project_id WHERE m.product_id=? ORDER BY m.match_score DESC`
  ).bind(id).all()).results ?? [];
  const sources = (await db.prepare("SELECT url, title, first_seen_at FROM product_sources WHERE product_id=? ORDER BY id").bind(id).all()).results ?? [];
  const projects = (await db.prepare("SELECT id, name FROM user_projects ORDER BY name").all()).results ?? [];
  return c.render(
    <ProductCardPage
      data={{
        product: product as unknown as Record<string, unknown>,
        scores: (scores as unknown as Record<string, unknown>) ?? null,
        features: features as never,
        translations: translations as never,
        evidence: evidence as never,
        matches: (matches as unknown[]).map((m) => {
          const r = m as Record<string, unknown>;
          return {
            id: Number(r.id), project: String(r.project ?? ""), match_type: String(r.match_type ?? ""),
            reason: String(r.reason ?? ""), recommended_feature: String(r.recommended_feature ?? ""),
            estimated_effort: String(r.estimated_effort ?? ""), match_score: Number(r.match_score ?? 0),
            confidence: String(r.confidence ?? ""), review_status: String(r.review_status ?? ""),
          };
        }),
        sources: sources as never,
        projects: projects as never,
      }}
      authWarning={warn(c)}
    />
  );
});

app.get("/products/:id/export.md", async (c) => {
  const id = Number(c.req.param("id"));
  const card = await loadCard(c.env, id);
  if (!card) return c.notFound();
  return c.body(productToMarkdown(card), 200, {
    "content-type": "text/markdown; charset=utf-8",
    "content-disposition": `attachment; filename="product-${id}.md"`,
  });
});

// ---------- Действия с карточкой ----------
app.post("/products/:id/action", async (c) => {
  const id = Number(c.req.param("id"));
  const actionRaw = c.req.query("action") || (await c.req.parseBody()).action;
  const action = typeof actionRaw === "string" ? actionRaw : "";
  const map: Record<string, string> = { confirm: "confirmed", reject: "rejected", favorite: "favorite", unfavorite: "unfavorite" };
  if (action === "favorite" || action === "unfavorite") {
    await c.env.DB.prepare("UPDATE products SET favorite=?, updated_at=datetime('now') WHERE id=?").bind(action === "favorite" ? 1 : 0, id).run();
  } else if (map[action]) {
    await c.env.DB.prepare("UPDATE products SET status=?, updated_at=datetime('now') WHERE id=?").bind(map[action], id).run();
  }
  return c.redirect(`/products/${id}`);
});

app.post("/products/:id/edit", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.parseBody();
  if (typeof body.category === "string" && body.category.trim()) {
    await c.env.DB.prepare("UPDATE products SET category=?, updated_at=datetime('now') WHERE id=?").bind(body.category.trim(), id).run();
  }
  // Ручные переопределения оценок (раздел 11 ТЗ).
  const overrides: Record<string, number> = {};
  for (const k of ["demand", "monetization", "adaptation", "novelty", "evidence"]) {
    const v = body[`score_${k}`];
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) overrides[k] = Math.max(0, Math.min(5, Number(v)));
  }
  if (Object.keys(overrides).length > 0) {
    const existing = await c.env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(`score_override_${id}`).first<{ value: string }>();
    const merged = { ...safeJsonParse<Record<string, number>>(existing?.value ?? "{}", {}), ...overrides };
    await c.env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(`score_override_${id}`, JSON.stringify(merged))
      .run();
    const { recalcScoresForProduct } = await import("./pipeline/scoring_db");
    await recalcScoresForProduct(c.env, id);
  }
  return c.redirect(`/products/${id}`);
});

app.post("/translations/:id/edit", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.parseBody();
  const tr = await c.env.DB.prepare("SELECT product_id FROM translations WHERE id=?").bind(id).first<{ product_id: number }>();
  await c.env.DB.prepare("UPDATE translations SET literal_translation=?, normalized_meaning=? WHERE id=?")
    .bind(String(body.literal_translation ?? ""), String(body.normalized_meaning ?? ""), id)
    .run();
  return c.redirect(`/products/${tr?.product_id ?? ""}`);
});

app.post("/matches/:id/review", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.parseBody();
  const m = await c.env.DB.prepare("SELECT product_id FROM matches WHERE id=?").bind(id).first<{ product_id: number }>();
  const decision = String(body.decision ?? "pending");
  await c.env.DB.prepare("UPDATE matches SET review_status=? WHERE id=?").bind(decision === "accepted" ? "accepted" : "rejected", id).run();
  return c.redirect(`/products/${m?.product_id ?? ""}`);
});

// ---------- Проекты ----------
app.get("/projects", async (c) => {
  const rows = (await c.env.DB.prepare(
    `SELECT up.*, (SELECT COUNT(*) FROM matches m WHERE m.user_project_id=up.id) AS matches_count FROM user_projects up ORDER BY up.id`
  ).all()).results ?? [];
  return c.render(
    <ProjectsPage
      projects={rows.map((r) => {
        const x = r as Record<string, string | undefined>;
        return {
          id: Number(x.id), name: x.name ?? "", description: x.description ?? "",
          target_users: safeJsonParse<string[]>(x.target_users_json, []),
          existing_features: safeJsonParse<string[]>(x.existing_features_json, []),
          technical_stack: x.technical_stack ?? "", current_stage: x.current_stage ?? "",
          monetization_model: x.monetization_model ?? "", constraints: x.constraints ?? "",
          matches_count: Number(x.matches_count ?? 0),
        };
      })}
      authWarning={warn(c)}
    />
  );
});

app.post("/projects", async (c) => {
  const b = await c.req.parseBody();
  const str = (k: string) => String(b[k] ?? "").trim();
  const list = (k: string) => str(k).split(",").map((s) => s.trim()).filter(Boolean);
  await c.env.DB.prepare(
    "INSERT INTO user_projects (name, description, target_users_json, existing_features_json, technical_stack, current_stage, monetization_model, constraints) VALUES (?,?,?,?,?,?,?,?)"
  )
    .bind(str("name"), str("description"), JSON.stringify(list("target_users")), JSON.stringify(list("existing_features")), str("technical_stack"), str("current_stage"), str("monetization_model"), str("constraints"))
    .run();
  await enqueue(c.env, "rematch_all", {});
  return c.redirect("/projects");
});

app.post("/projects/:id/delete", async (c) => {
  const id = Number(c.req.param("id"));
  await c.env.DB.prepare("DELETE FROM matches WHERE user_project_id=?").bind(id).run();
  await c.env.DB.prepare("DELETE FROM user_projects WHERE id=?").bind(id).run();
  return c.redirect("/projects");
});

// ---------- Источники ----------
app.get("/sources", async (c) => {
  const rows = (await c.env.DB.prepare("SELECT * FROM sources ORDER BY id").all()).results ?? [];
  return c.render(
    <SourcesPage
      sources={rows.map((r) => r as never)}
      collectionPaused={await isCollectionPaused(c.env.DB)}
      authWarning={warn(c)}
    />
  );
});

app.post("/admin/collection/toggle", async (c) => {
  const paused = await isCollectionPaused(c.env.DB);
  await c.env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('collection_paused', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
  )
    .bind(paused ? "0" : "1")
    .run();
  return c.redirect("/sources");
});

app.post("/sources", async (c) => {
  const b = await c.req.parseBody();
  const str = (k: string) => String(b[k] ?? "").trim();
  await c.env.DB.prepare("INSERT INTO sources (name, source_type, base_url, adapter_name, crawl_frequency, status) VALUES (?,?,?,?,?, 'active')")
    .bind(str("name"), str("source_type"), str("base_url"), str("adapter_name"), str("crawl_frequency"))
    .run();
  return c.redirect("/sources");
});

app.post("/sources/:id/status", async (c) => {
  const id = Number(c.req.param("id"));
  const b = await c.req.parseBody();
  const status = String(b.status ?? "paused");
  if (["active", "paused"].includes(status)) {
    await c.env.DB.prepare("UPDATE sources SET status=? WHERE id=?").bind(status, id).run();
  }
  return c.redirect("/sources");
});

// ---------- Инфографика ----------
app.get("/insights", async (c) => {
  const stats = await gatherStats(c.env, new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 19).replace("T", " "), new Date().toISOString().slice(0, 19).replace("T", " "));
  const meta = { title: "Инфографика находок", dataUrl: "/export/products.json", dateLabel: new Date().toISOString().slice(0, 10) };
  const chainRows = (
    (
      await c.env.DB.prepare(
        `SELECT p.name_ru, p.name_original, p.complaints_json, p.requested_features_json, p.adaptation_opportunities_json, p.pricing_json, p.monetization_model, s.overall_score
         FROM products p LEFT JOIN scores s ON s.product_id = p.id
         WHERE p.status != 'rejected' ORDER BY s.overall_score DESC LIMIT 30`
      ).all()
    ).results ?? []
  ) as Record<string, unknown>[];
  const svg = [
    bubbleChart(stats.bubbles, stats.categories, meta),
    flowChart(chainsFromRows(chainRows, 5), meta),
    donutChart(stats.topCategories.length ? stats.topCategories : [{ label: "нет данных", value: 0 }], meta),
    barChart(stats.repeatedFeatures.length ? stats.repeatedFeatures : [{ label: "нет данных", value: 0 }], meta, "chart-features", "#3bb273"),
    lineChart(stats.dynamics.length ? stats.dynamics : [{ label: "—", value: 0 }], meta),
  ].join("\n");
  return c.render(<InsightsPage html={{ __html: svg }} authWarning={warn(c)} />);
});

// ---------- Отчёты ----------
app.get("/reports", async (c) => {
  const rows = (await c.env.DB.prepare("SELECT id, period_start, period_end, created_at FROM weekly_reports ORDER BY id DESC LIMIT 50").all()).results ?? [];
  const monthly = (await c.env.DB.prepare("SELECT id, period_start, period_end, created_at FROM monthly_reports ORDER BY id DESC LIMIT 24").all()).results ?? [];
  return c.render(
    <ReportsPage
      reports={rows.map((r) => r as never)}
      monthly={monthly.map((r) => r as never)}
      authWarning={warn(c)}
    />
  );
});

app.get("/reports/:id", async (c) => {
  const row = await c.env.DB.prepare("SELECT html FROM weekly_reports WHERE id=?").bind(Number(c.req.param("id"))).first<{ html: string }>();
  if (!row) return c.notFound();
  return c.html(row.html);
});

app.get("/reports/:id/download", async (c) => {
  const row = await c.env.DB.prepare("SELECT html, period_start, period_end FROM weekly_reports WHERE id=?").bind(Number(c.req.param("id"))).first<{ html: string; period_start: string; period_end: string }>();
  if (!row) return c.notFound();
  return c.body(row.html, 200, {
    "content-type": "text/html; charset=utf-8",
    "content-disposition": `attachment; filename="weekly-report-${row.period_start.slice(0, 10)}_${row.period_end.slice(0, 10)}.html"`,
  });
});

app.get("/reports/:id/markdown", async (c) => {
  const row = await c.env.DB.prepare("SELECT html, period_start, period_end FROM weekly_reports WHERE id=?").bind(Number(c.req.param("id"))).first<{ html: string; period_start: string; period_end: string }>();
  if (!row) return c.notFound();
  const md = reportHtmlToMarkdown(row.html);
  return c.body(md, 200, {
    "content-type": "text/markdown; charset=utf-8",
    "content-disposition": `attachment; filename="weekly-report-${row.period_start.slice(0, 10)}_${row.period_end.slice(0, 10)}.md"`,
  });
});

app.get("/monthly/:id", async (c) => {
  const row = await c.env.DB.prepare("SELECT html FROM monthly_reports WHERE id=?").bind(Number(c.req.param("id"))).first<{ html: string }>();
  if (!row) return c.notFound();
  return c.html(row.html);
});

app.get("/monthly/:id/download", async (c) => {
  const row = await c.env.DB.prepare("SELECT html, period_start, period_end FROM monthly_reports WHERE id=?").bind(Number(c.req.param("id"))).first<{ html: string; period_start: string; period_end: string }>();
  if (!row) return c.notFound();
  return c.body(row.html, 200, {
    "content-type": "text/html; charset=utf-8",
    "content-disposition": `attachment; filename="monthly-report-${row.period_start.slice(0, 10)}_${row.period_end.slice(0, 10)}.html"`,
  });
});

app.get("/monthly/:id/json", async (c) => {
  const row = await c.env.DB.prepare("SELECT stats_json, period_start, period_end FROM monthly_reports WHERE id=?").bind(Number(c.req.param("id"))).first<{ stats_json: string; period_start: string; period_end: string }>();
  if (!row) return c.notFound();
  return c.body(JSON.stringify({ period_start: row.period_start, period_end: row.period_end, stats: JSON.parse(row.stats_json) }, null, 2), 200, {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="monthly-report-${row.period_start.slice(0, 10)}.json"`,
  });
});

app.get("/monthly/:id/markdown", async (c) => {
  const row = await c.env.DB.prepare("SELECT html, period_start, period_end FROM monthly_reports WHERE id=?").bind(Number(c.req.param("id"))).first<{ html: string; period_start: string; period_end: string }>();
  if (!row) return c.notFound();
  const md = reportHtmlToMarkdown(row.html);
  return c.body(md, 200, {
    "content-type": "text/markdown; charset=utf-8",
    "content-disposition": `attachment; filename="monthly-report-${row.period_start.slice(0, 10)}_${row.period_end.slice(0, 10)}.md"`,
  });
});

app.get("/reports/:id/json", async (c) => {
  const row = await c.env.DB.prepare("SELECT stats_json, period_start, period_end FROM weekly_reports WHERE id=?").bind(Number(c.req.param("id"))).first<{ stats_json: string; period_start: string; period_end: string }>();
  if (!row) return c.notFound();
  return c.body(JSON.stringify({ period_start: row.period_start, period_end: row.period_end, stats: JSON.parse(row.stats_json) }, null, 2), 200, {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="weekly-report-${row.period_start.slice(0, 10)}.json"`,
  });
});

// ---------- Задачи и журнал ----------
app.get("/jobs", async (c) => {
  const jobs = (await c.env.DB.prepare("SELECT * FROM jobs ORDER BY id DESC LIMIT 100").all()).results ?? [];
  const errors = (await c.env.DB.prepare(
    `SELECT el.*, s.name AS source FROM error_log el LEFT JOIN sources s ON s.id=el.source_id ORDER BY el.id DESC LIMIT 100`
  ).all()).results ?? [];
  const q = (sql: string) => c.env.DB.prepare(sql).first<{ c: number }>();
  const queueInfo = {
    pending: (await q("SELECT COUNT(*) c FROM jobs WHERE status='pending'"))?.c ?? 0,
    retry: (await q("SELECT COUNT(*) c FROM jobs WHERE status='retry'"))?.c ?? 0,
    running: (await q("SELECT COUNT(*) c FROM jobs WHERE status='running'"))?.c ?? 0,
  };
  const llm = {
    totals: await getUsageTotals(c.env),
    prices: await getLlmPrices(c.env),
    rows: await listRecentUsage(c.env, 15),
    configured: llmAvailable(resolveLlmConfig(c.env)),
  };
  return c.render(
    <JobsPage
      jobs={jobs as never}
      errors={errors as never}
      queueInfo={queueInfo}
      llm={llm}
      authWarning={warn(c)}
    />
  );
});

// ---------- Логин ----------
app.get("/login", (c) => c.render(<LoginPage hint={c.env.ADMIN_PASSWORD === "demo" ? "Демо-режим песочницы: пароль demo (задан в .dev.vars)." : undefined} />));
app.post("/login", async (c) => {
  const b = await c.req.parseBody();
  const password = String(b.password ?? "");
  if (c.env.ADMIN_PASSWORD && password === c.env.ADMIN_PASSWORD) {
    await createSession(c);
    return c.redirect("/");
  }
  return c.render(<LoginPage error="Неверный пароль." />);
});
app.get("/logout", async (c) => {
  await destroySession(c);
  return c.redirect("/login");
});

// ---------- Ручные операции и админ-действия ----------

app.get("/admin/url", (c) => c.render(<AddUrlPage authWarning={warn(c)} />));

app.post("/admin/url", async (c) => {
  const b = await c.req.parseBody();
  const url = String(b.url ?? "").trim();
  const title = String(b.title ?? "").trim();
  const text = String(b.text ?? "").trim();
  const result = await addManualUrl(c.env, url, { title, text: text || undefined });
  if (!result.ok && result.error) {
    return c.render(<AddUrlPage error={result.error} authWarning={warn(c)} />);
  }
  // Сразу обработать вставленную запись, чтобы карточка появилась мгновенно.
  if (result.itemId) {
    const batch = await runQueueBatch(c.env, 1);
    if (batch.failed > 0) {
      return c.render(<AddUrlPage success={`Запись #${result.itemId} добавлена, но обработка не удалась — смотрите журнал задач.`} authWarning={warn(c)} />);
    }
    const pid = (await c.env.DB.prepare("SELECT source_item_id FROM products WHERE source_item_id=? ORDER BY id DESC LIMIT 1").bind(result.itemId).first<{ source_item_id: number }>());
    if (pid) return c.redirect(`/products/${(await c.env.DB.prepare("SELECT id FROM products WHERE source_item_id=? ORDER BY id DESC LIMIT 1").bind(result.itemId).first<{ id: number }>())?.id}`);
  }
  return c.render(<AddUrlPage success="Запись добавлена и поставлена в очередь обработки." authWarning={warn(c)} />);
});

app.post("/admin/collect", async (c) => {
  const b = await c.req.parseBody();
  const sourceId = b.source_id ? Number(b.source_id) : null;
  if (sourceId) {
    const { collectSource } = await import("./pipeline/collect");
    await collectSource(c.env, sourceId);
    const batch = await runQueueBatch(c.env, 15);
    await logError(c.env, `Ручной сбор источника #${sourceId}: вставлено записей, задачи: ${batch.completed} выполнено, ${batch.retried} на повтор`, { level: "info", sourceId });
    return c.redirect("/sources");
  }
  const sources = (await c.env.DB.prepare("SELECT id FROM sources WHERE status='active'").all<{ id: number }>()).results ?? [];
  await enqueueMany(c.env, sources.map((s) => ({ type: "collect_source" as const, payload: { source_id: s.id } })));
  const batch = await runQueueBatch(c.env, 10);
  return c.redirect("/jobs");
});

app.post("/admin/queue/run", async (c) => {
  await drainQueue(c.env, 200, 20_000);
  return c.redirect("/jobs");
});

app.post("/admin/rescore", async (c) => {
  await enqueue(c.env, "rescore_all", {});
  await runQueueBatch(c.env, 5);
  return c.redirect("/jobs");
});

app.post("/admin/rematch", async (c) => {
  await enqueue(c.env, "rematch_all", {});
  await runQueueBatch(c.env, 5);
  return c.redirect("/jobs");
});

app.post("/admin/report", async (c) => {
  await generateWeeklyReport(c.env);
  return c.redirect("/reports");
});

app.post("/admin/monthly-report", async (c) => {
  await generateMonthlyReport(c.env);
  return c.redirect("/reports");
});

app.post("/admin/reprocess-no-llm", async (c) => {
  // Карточки manual_review, созданные без LLM: удаляем их, записи возвращаем
  // в очередь — после настройки LLM_API_KEY они пройдут перевод и анализ.
  const prods = (
    await c.env.DB.prepare("SELECT id, source_item_id FROM products WHERE status='manual_review' AND source_item_id IS NOT NULL").all<{
      id: number;
      source_item_id: number;
    }>()
  ).results ?? [];
  const itemIds = [...new Set(prods.map((p) => Number(p.source_item_id)).filter((n) => Number.isInteger(n)))];
  if (itemIds.length > 0) {
    const itemPh = itemIds.join(",");
    await c.env.DB.prepare(
      `UPDATE raw_items SET processing_status='new', error_message=NULL WHERE id IN (${itemPh}) AND processing_status='completed'`
    ).run();
    await enqueueMany(
      c.env,
      itemIds.slice(0, 500).map((id) => ({ type: "process_item" as const, payload: { item_id: id } }))
    );
  }
  const prodIds = prods.map((p) => Number(p.id)).filter((n) => Number.isInteger(n));
  if (prodIds.length > 0) {
    const ph = prodIds.join(",");
    const children = ["matches", "product_sources", "product_features", "translations", "evidence", "scores"];
    await c.env.DB.batch([
      ...children.map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE product_id IN (${ph})`)),
      c.env.DB.prepare(`DELETE FROM products WHERE id IN (${ph})`),
    ]);
  }
  return c.redirect("/jobs");
});

app.post("/admin/llm-prices", async (c) => {
  const body = await c.req.parseBody();
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  await setLlmPrices(c.env, {
    input1m: num(body.input1m),
    cacheHit1m: num(body.cacheHit1m),
    output1m: num(body.output1m),
  });
  return c.redirect("/jobs");
});

app.post("/admin/retry-failed", async (c) => {
  const failed = (await c.env.DB.prepare("SELECT job_type, payload_json FROM jobs WHERE status='failed' LIMIT 50").all<{ job_type: string; payload_json: string }>()).results ?? [];
  await enqueueMany(c.env, failed.map((j) => ({ type: j.job_type as never, payload: JSON.parse(j.payload_json) })));
  return c.redirect("/jobs");
});

// ---------- Экспорт ----------

async function loadCard(env: Env, id: number) {
  const product = await env.DB.prepare("SELECT * FROM products WHERE id=?").bind(id).first<ProductRow>();
  if (!product) return null;
  const scores = await env.DB.prepare("SELECT * FROM scores WHERE product_id=?").bind(id).first<ScoresRow>();
  const evidence = (await env.DB.prepare("SELECT * FROM evidence WHERE product_id=?").bind(id).all()).results ?? [];
  const features = (await env.DB.prepare("SELECT feature_original, feature_ru, feature_type FROM product_features WHERE product_id=?").bind(id).all()).results ?? [];
  const sources = (await env.DB.prepare("SELECT url FROM product_sources WHERE product_id=?").bind(id).all<{ url: string }>()).results ?? [];
  return productToCard(product, scores, evidence as never, features as never, sources.map((s) => s.url));
}

app.get("/export/products.json", async (c) => {
  const rows = (await c.env.DB.prepare("SELECT id FROM products WHERE status != 'rejected' ORDER BY id").all<{ id: number }>()).results ?? [];
  const cards = [];
  for (const r of rows) {
    const card = await loadCard(c.env, r.id);
    if (card) cards.push(card);
  }
  return c.body(JSON.stringify({ exported_at: new Date().toISOString(), count: cards.length, products: cards }, null, 2), 200, {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": "attachment; filename=products.json",
  });
});

app.get("/export/products.csv", async (c) => {
  const rows = (await c.env.DB.prepare("SELECT id FROM products WHERE status != 'rejected' ORDER BY id").all<{ id: number }>()).results ?? [];
  const cards = [];
  for (const r of rows) {
    const card = await loadCard(c.env, r.id);
    if (card) cards.push(card);
  }
  return c.body(productsToCsv(cards), 200, {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": "attachment; filename=products.csv",
  });
});

app.get("/export/products.md", async (c) => {
  const rows = (await c.env.DB.prepare("SELECT id FROM products WHERE status != 'rejected' ORDER BY id").all<{ id: number }>()).results ?? [];
  const cards = [];
  for (const r of rows) {
    const card = await loadCard(c.env, r.id);
    if (card) cards.push(card);
  }
  return c.body(productsToMarkdown(cards), 200, {
    "content-type": "text/markdown; charset=utf-8",
    "content-disposition": "attachment; filename=products.md",
  });
});

app.get("/export/projects.csv", async (c) => {
  const rows = (await c.env.DB.prepare("SELECT * FROM user_projects ORDER BY id").all<UserProjectRow>()).results ?? [];
  const { projectsToCsv } = await import("./export/exporters");
  return c.body(projectsToCsv(rows), 200, {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": "attachment; filename=projects.csv",
  });
});

// ---------- 404 ----------
app.notFound((c) => c.html("<h1>404 — страница не найдена</h1><p><a href='/'>На главную</a></p>", 404));

// ---------- Cron-планировщик (раздел 11 ТЗ) ----------

async function scheduledCron(env: Env, cron: string): Promise<void> {
  if (cron === "0 4 1 * *") {
    // Ежемесячно (1-е число): отчёт по динамике категорий.
    await enqueue(env, "monthly_report", {});
  } else if (cron === "0 4 * * 1") {
    // Еженедельная обработка: обновление метрик → пересчёт → сопоставление → отчёт.
    const products = (await env.DB.prepare("SELECT id FROM products WHERE status != 'rejected'").all<{ id: number }>()).results ?? [];
    await enqueueMany(env, products.map((p) => ({ type: "refresh_evidence" as const, payload: { product_id: p.id } })));
    await enqueue(env, "rescore_all", {});
    await enqueue(env, "rematch_all", {});
    await enqueue(env, "weekly_report", {});
  } else if (cron === "0 3 * * *") {
    // Ежедневный сбор (одно окно раз в сутки): все daily-источники + weekly-источники,
    // у которых прошла неделя с последнего успешного сбора.
    if (await isCollectionPaused(env.DB)) {
      // Кнопка «Приостановить приём новых идей»: сбор не ставим, долечку — ставим.
      await logError(env, "Автосбор приостановлен (кнопка на /sources) — новые идеи сегодня не собирались", { level: "info" });
    } else {
      const sources = (
        await env.DB.prepare("SELECT id, crawl_frequency, last_success_at FROM sources WHERE status='active'").all<{
          id: number;
          crawl_frequency: string;
          last_success_at: string | null;
        }>()
      ).results ?? [];
      const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 19).replace("T", " ");
      const due = sources.filter(
        (s) => s.crawl_frequency === "daily" || (s.crawl_frequency === "weekly" && (!s.last_success_at || s.last_success_at < weekAgo))
      );
      await enqueueMany(
        env,
        due.map((s) => ({ type: "collect_source" as const, payload: { source_id: s.id } }))
      );
    }
    // Повтор обработки зависших записей (идёт и на паузе — это не новые идеи).
    const stale = (await env.DB.prepare("SELECT id FROM raw_items WHERE processing_status IN ('new','failed') AND is_duplicate=0 LIMIT 20").all<{ id: number }>()).results ?? [];
    await enqueueMany(env, stale.map((s) => ({ type: "process_item" as const, payload: { item_id: s.id } })));
  }
  // Отработка очереди на любом cron (дренажный "*/10 * * * *" чистит её
  // каждые 10 минут без ручных кликов): до 200 задач с лимитом по времени.
  await drainQueue(env, 200, 60_000);
}

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    await ensureDatabase(env.DB);
    await scheduledCron(env, event.cron);
  },
} satisfies ExportedHandler<Env>;
