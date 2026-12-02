-- Объединённая схема для D1 SQL Console (Cloudflare Dashboard → D1 → Console).
-- Идемпотентна: можно запускать повторно. Соответствует migrations/0001+0002+0003.

-- ============================================================
-- Система продуктовой разведки китайских микропроектов
-- Схема БД (Cloudflare D1, SQLite) — соответствует разделу 6 ТЗ.
-- ============================================================

-- 6.1 sources: источники данных
CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,            -- rss | atom | sitemap | github_search | html_list | manual | api
  base_url TEXT NOT NULL,
  adapter_name TEXT NOT NULL,           -- имя адаптера-обработчика
  status TEXT NOT NULL DEFAULT 'active',  -- active | paused | error | requires_auth
  crawl_frequency TEXT NOT NULL DEFAULT 'daily', -- daily | weekly | manual
  last_success_at TEXT,
  last_error_at TEXT,
  last_error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6.2 raw_items: сырые записи
CREATE TABLE IF NOT EXISTS raw_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER REFERENCES sources(id),
  url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  title_original TEXT DEFAULT '',
  author_original TEXT DEFAULT '',
  raw_text TEXT DEFAULT '',
  raw_html_path TEXT DEFAULT '',        -- r2://<bucket>/<key> при наличии R2
  language TEXT NOT NULL DEFAULT 'zh',
  published_at TEXT,
  collected_at TEXT NOT NULL DEFAULT (datetime('now')),
  content_hash TEXT,
  dedup_group_id TEXT,
  duplicate_of_id INTEGER,
  is_duplicate INTEGER NOT NULL DEFAULT 0,
  processing_status TEXT NOT NULL DEFAULT 'new',
    -- new | queued | extracting | analyzing | completed | manual_review | failed | duplicate
  error_message TEXT,
  source_metadata_json TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_raw_canonical ON raw_items(canonical_url);
CREATE INDEX IF NOT EXISTS idx_raw_hash ON raw_items(content_hash);
CREATE INDEX IF NOT EXISTS idx_raw_status ON raw_items(processing_status);

-- 6.3 products: карточки продуктов
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_original TEXT NOT NULL,
  name_ru TEXT DEFAULT '',
  canonical_domain TEXT DEFAULT '',
  canonical_url TEXT DEFAULT '',
  category TEXT DEFAULT '',
  problem TEXT DEFAULT '',
  solution TEXT DEFAULT '',
  core_mechanic TEXT DEFAULT '',
  target_users_json TEXT DEFAULT '[]',
  pricing_json TEXT DEFAULT '[]',
  monetization_model TEXT DEFAULT 'unknown',
    -- subscription | freemium | paid_license | ads | donation | commission | usage_based | paid_per_use | free | unknown
  claimed_metrics_json TEXT DEFAULT '[]',
  complaints_json TEXT DEFAULT '[]',
  requested_features_json TEXT DEFAULT '[]',
  distribution_channels_json TEXT DEFAULT '[]',
  adaptation_opportunities_json TEXT DEFAULT '[]',
  legal_risks_json TEXT DEFAULT '[]',
  uncertainties_json TEXT DEFAULT '[]',
  open_source INTEGER NOT NULL DEFAULT 0,
  license TEXT DEFAULT 'unknown',
  confidence REAL NOT NULL DEFAULT 0,   -- 0..1 уверенность анализа
  status TEXT NOT NULL DEFAULT 'new',
    -- new | manual_review | confirmed | rejected
  favorite INTEGER NOT NULL DEFAULT 0,
  review_note TEXT DEFAULT '',
  source_item_id INTEGER REFERENCES raw_items(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_products_domain ON products(canonical_domain);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);

-- 6.4 product_features
CREATE TABLE IF NOT EXISTS product_features (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  feature_original TEXT DEFAULT '',
  feature_ru TEXT NOT NULL,
  feature_type TEXT DEFAULT 'core',     -- core | monetization | requested
  source_item_id INTEGER,
  confidence REAL DEFAULT 0.5
);
CREATE INDEX IF NOT EXISTS idx_features_product ON product_features(product_id);
CREATE INDEX IF NOT EXISTS idx_features_ru ON product_features(feature_ru);

-- Переводы значимых фрагментов (раздел 5.4 ТЗ)
CREATE TABLE IF NOT EXISTS translations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  original TEXT NOT NULL,
  literal_translation TEXT NOT NULL,
  normalized_meaning TEXT NOT NULL,
  translation_confidence REAL DEFAULT 0,
  ambiguous_terms_json TEXT DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Связь продукта со всеми найденными источниками (раздел 5.2 ТЗ)
CREATE TABLE IF NOT EXISTS product_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  raw_item_id INTEGER REFERENCES raw_items(id),
  url TEXT NOT NULL,
  title TEXT DEFAULT '',
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6.5 evidence: признаки спроса (раздел 5.6 ТЗ)
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  evidence_type TEXT NOT NULL,
    -- traffic | traffic_sources | keywords | reviews | installs | stars | forks |
    -- releases | activity | mentions | pricing | revenue_claim | purchases | author_activity
  metric TEXT DEFAULT '',
  value TEXT DEFAULT '',
  unit TEXT DEFAULT '',
  source_url TEXT DEFAULT '',
  observed_at TEXT NOT NULL DEFAULT (datetime('now')),
  reliability REAL NOT NULL DEFAULT 0.5, -- 0..1
  notes TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_evidence_product ON evidence(product_id);

-- 6.6 scores: оценки (0..5), версия формулы обязательна
CREATE TABLE IF NOT EXISTS scores (
  product_id INTEGER PRIMARY KEY REFERENCES products(id),
  demand_score REAL NOT NULL DEFAULT 0,
  monetization_score REAL NOT NULL DEFAULT 0,
  adaptation_score REAL NOT NULL DEFAULT 0,
  novelty_score REAL NOT NULL DEFAULT 0,
  evidence_score REAL NOT NULL DEFAULT 0,
  overall_score REAL NOT NULL DEFAULT 0,
  score_version TEXT NOT NULL DEFAULT '',
  explanations_json TEXT DEFAULT '{}',
  calculated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6.7 user_projects: проекты пользователя
CREATE TABLE IF NOT EXISTS user_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  target_users_json TEXT DEFAULT '[]',
  existing_features_json TEXT DEFAULT '[]',
  technical_stack TEXT DEFAULT '',
  current_stage TEXT DEFAULT '',        -- idea | prototype | mvp | production
  monetization_model TEXT DEFAULT '',
  constraints TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6.8 matches: сопоставление продуктов с проектами
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  user_project_id INTEGER NOT NULL REFERENCES user_projects(id),
  match_type TEXT DEFAULT 'feature_add', -- same_audience | feature_add | competitor | distribution
  reason TEXT DEFAULT '',
  recommended_feature TEXT DEFAULT '',
  estimated_effort TEXT DEFAULT '',
  match_score REAL DEFAULT 0,           -- 0..1
  confidence TEXT DEFAULT 'low',        -- low | medium | high
  review_status TEXT DEFAULT 'pending', -- pending | accepted | rejected
  engine TEXT DEFAULT 'heuristic',      -- heuristic | llm
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_matches_project ON matches(user_project_id);

-- Очередь задач (раздел 11 ТЗ): pending → running → completed / failed → retry
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_type TEXT NOT NULL,
    -- collect_source | process_item | refresh_evidence | rescore_all | rematch_all | weekly_report
  payload_json TEXT DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending', -- pending | running | completed | failed | retry
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_after TEXT DEFAULT (datetime('now')),
  started_at TEXT,
  finished_at TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, run_after);

-- Журнал ошибок и событий
CREATE TABLE IF NOT EXISTS error_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER,
  job_id INTEGER,
  level TEXT NOT NULL DEFAULT 'error',  -- info | warning | error
  message TEXT NOT NULL,
  context_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_errors_created ON error_log(created_at);

-- Еженедельные отчёты (раздел 10 ТЗ)
CREATE TABLE IF NOT EXISTS weekly_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  html TEXT NOT NULL,
  stats_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Настройки: веса скоринга, пороги дедупликации и т.п.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('scoring_weights', '{"demand":0.30,"monetization":0.25,"adaptation":0.25,"novelty":0.10,"evidence":0.10}'),
  ('score_version', 'v1-d30-m25-a25-n10-e10'),
  ('dedup_title_threshold', '0.82');

-- 0002: ежемесячный отчёт по динамике категорий (концепция: «раз в месяц — отчёт по изменениям»).

CREATE TABLE IF NOT EXISTS monthly_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  html TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 0003: учёт расходов на LLM-запросы (важное требование владельца).
-- Каждый вызов модели записывается с токенами, стоимостью и задержкой.
-- Цены — USD за 1 млн токенов; дефолты соответствуют deepseek-chat,
-- сверить актуальные на https://platform.deepseek.com/#pricing (правятся в панели).

CREATE TABLE IF NOT EXISTS llm_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  purpose TEXT NOT NULL DEFAULT '',            -- translation | analysis | match | chat
  provider TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cache_hit_tokens INTEGER NOT NULL DEFAULT 0, -- DeepSeek: чтение кеша (если есть)
  cost_usd REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1                -- 1 = ответ получен, 0 = ошибка вызова
);

CREATE INDEX IF NOT EXISTS idx_llm_usage_created ON llm_usage (created_at);

-- Цены LLM (USD за 1M токенов). Хранятся в settings, меняются из панели /jobs.
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('llm_price_input_1m', '0.27'),
  ('llm_price_cache_hit_1m', '0.07'),
  ('llm_price_output_1m', '1.10');
