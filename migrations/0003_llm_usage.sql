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
