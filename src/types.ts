// Общие типы системы.

export interface Env {
  DB: D1Database;
  AI?: Ai;
  STORAGE?: R2Bucket;
  ASSETS?: Fetcher;
  ADMIN_PASSWORD?: string;
  AUTH_SECRET?: string;
  LLM_PROVIDER?: "workers_ai" | "openai_compatible" | "none";
  LLM_MODEL?: string;
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  GITHUB_TOKEN?: string;
}

// --- Сырая запись (раздел 4.3 ТЗ) ---
export interface RawRecord {
  source_id: number;
  source_type: string;
  source_url: string;
  canonical_url: string;
  title_original: string;
  author_original: string;
  published_at: string | null;
  collected_at: string;
  raw_html_path: string;
  raw_text: string;
  language: string;
  media_urls: string[];
  source_metadata: Record<string, unknown>;
}

export interface SourceRow {
  id: number;
  name: string;
  source_type: string;
  base_url: string;
  adapter_name: string;
  status: "active" | "paused" | "error" | "requires_auth";
  crawl_frequency: string;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error_message: string | null;
  created_at: string;
}

export interface RawItemRow {
  id: number;
  source_id: number | null;
  url: string;
  canonical_url: string;
  title_original: string;
  author_original: string;
  raw_text: string;
  raw_html_path: string;
  language: string;
  published_at: string | null;
  collected_at: string;
  content_hash: string | null;
  dedup_group_id: string | null;
  duplicate_of_id: number | null;
  is_duplicate: number;
  processing_status: string;
  error_message: string | null;
  source_metadata_json: string;
}

export interface ProductRow {
  id: number;
  name_original: string;
  name_ru: string;
  canonical_domain: string;
  canonical_url: string;
  category: string;
  problem: string;
  solution: string;
  core_mechanic: string;
  target_users_json: string;
  pricing_json: string;
  monetization_model: string;
  claimed_metrics_json: string;
  complaints_json: string;
  requested_features_json: string;
  distribution_channels_json: string;
  adaptation_opportunities_json: string;
  legal_risks_json: string;
  uncertainties_json: string;
  open_source: number;
  license: string;
  confidence: number;
  status: string;
  favorite: number;
  review_note: string;
  source_item_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface EvidenceRow {
  id?: number;
  product_id: number;
  evidence_type: string;
  metric: string;
  value: string;
  unit: string;
  source_url: string;
  observed_at: string;
  reliability: number;
  notes: string;
}

export interface ScoresRow {
  product_id: number;
  demand_score: number;
  monetization_score: number;
  adaptation_score: number;
  novelty_score: number;
  evidence_score: number;
  overall_score: number;
  score_version: string;
  explanations_json: string;
  calculated_at: string;
}

export interface UserProjectRow {
  id: number;
  name: string;
  description: string;
  target_users_json: string;
  existing_features_json: string;
  technical_stack: string;
  current_stage: string;
  monetization_model: string;
  constraints: string;
  created_at: string;
  updated_at: string;
}

export interface MatchRow {
  id: number;
  product_id: number;
  user_project_id: number;
  match_type: string;
  reason: string;
  recommended_feature: string;
  estimated_effort: string;
  match_score: number;
  confidence: string;
  review_status: string;
  engine: string;
  created_at: string;
}

export interface JobRow {
  id: number;
  job_type: string;
  payload_json: string;
  status: "pending" | "running" | "completed" | "failed" | "retry";
  attempts: number;
  max_attempts: number;
  run_after: string;
  started_at: string | null;
  finished_at: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

// --- Результат LLM-анализа (схема 5.5 ТЗ) ---
export interface AnalysisResult {
  product_name: string;
  product_name_original: string;
  category: string;
  target_users: string[];
  problem: string;
  solution: string;
  core_mechanic: string;
  features: { original: string; ru: string; type: string }[];
  pricing: { plan: string; price: string; currency: string; period: string; notes: string }[];
  monetization_model: string;
  claimed_metrics: { text_original: string; text_ru: string; source_url?: string }[];
  user_complaints: string[];
  requested_features: string[];
  distribution_channels: string[];
  open_source: boolean;
  license: string;
  adaptation_opportunities: string[];
  legal_risks: string[];
  uncertainties: string[];
  confidence: number;
  adaptation_est_days?: number;
}

// --- Перевод фрагмента (схема 5.4 ТЗ) ---
export interface TranslationResult {
  original: string;
  literal_translation: string;
  normalized_meaning: string;
  translation_confidence: number;
  ambiguous_terms: string[];
}

export interface ScoringWeights {
  demand: number;
  monetization: number;
  adaptation: number;
  novelty: number;
  evidence: number;
}

export interface SubScores {
  demand: number;
  monetization: number;
  adaptation: number;
  novelty: number;
  evidence: number;
  explanations: Record<string, string>;
}

export interface CollectItem {
  url: string;
  title: string;
  author?: string;
  published_at?: string | null;
  raw_text: string;
  raw_html?: string;
  metadata?: Record<string, unknown>;
}
