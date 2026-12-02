// Сопоставление продуктов с проектами пользователя (раздел 8 ТЗ).
// Эвристика: пересечение аудитории, функций и категорий. Детерминировано, покрыто тестами.

import { safeJsonParse } from "./normalize";

const RU_STOPWORDS = new Set([
  "и", "в", "на", "с", "по", "для", "из", "от", "до", "при", "это", "как", "что", "то", "же",
  "не", "ни", "а", "но", "или", "у", "о", "об", "за", "их", "его", "ее", "them", "the", "a", "an", "of",
  "the", "и", "сервис", "систем", "пользовател", "может", "который",
]);

/** Токены для русских слов + отдельные латинские слова. Китайские символы — по биграммам. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  const words = text.toLowerCase().match(/[a-zа-яё][a-zа-яё-]{2,}|[a-z]+/gi) ?? [];
  for (const w of words) {
    const stem = w.slice(0, Math.max(4, w.length - 2));
    if (!RU_STOPWORDS.has(w) && stem.length >= 3) out.push(stem);
  }
  const zh = text.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const chunk of zh) {
    for (let i = 0; i < chunk.length - 1; i++) out.push(chunk.slice(i, i + 2));
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export interface ProjectForMatch {
  id: number;
  name: string;
  description: string;
  targetUsers: string[];
  existingFeatures: string[];
  technicalStack: string;
  constraints: string;
}

export interface ProductForMatch {
  id: number;
  nameRu: string;
  category: string;
  targetUsers: string[];
  features: { featureRu: string; featureType: string }[];
  coreMechanic: string;
  problem: string;
  adaptationScore: number; // 0..5
}

export interface MatchResult {
  user_project_id: number;
  match_type: "same_audience" | "feature_add" | "competitor" | "none";
  reason: string;
  recommended_feature: string;
  estimated_effort: string;
  match_score: number;
  confidence: "low" | "medium" | "high";
}

function effortText(adaptationScore: number): string {
  if (adaptationScore >= 5) return "1–3 дня";
  if (adaptationScore >= 4) return "3–7 дней";
  if (adaptationScore >= 3) return "1–3 недели";
  if (adaptationScore >= 2) return "несколько недель или месяцев";
  return "высокие трудозатраты / отдельная платформа";
}

/** Сопоставить один продукт со всеми проектами; возвращает лучший результат (или match_type none). */
export function matchProductToProjects(product: ProductForMatch, projects: ProjectForMatch[]): MatchResult {
  const productTokens = new Set(
    tokenize(
      [product.targetUsers.join(" "), product.features.map((f) => f.featureRu).join(" "), product.problem, product.coreMechanic].join(" ")
    )
  );
  const productFeatureSet = new Set(tokenize(product.features.map((f) => f.featureRu).join(" ")));

  let best: MatchResult | null = null;
  for (const project of projects) {
    const projectTokens = new Set(
      tokenize(
        [project.description, project.targetUsers.join(" "), project.existingFeatures.join(" "), project.technicalStack].join(" ")
      )
    );
    const audienceSim = jaccard(new Set(tokenize(product.targetUsers.join(" "))), new Set(tokenize(project.targetUsers.join(" "))));
    const overallSim = jaccard(productTokens, projectTokens);

    // Функции продукта, которых нет в проекте
    const missingFeatures = product.features.filter((f) => {
      const t = tokenize(f.featureRu);
      const overlap = t.filter((x) => projectTokens.has(x)).length / Math.max(1, t.length);
      return overlap < 0.5;
    });
    const coveredFeatures = product.features.length - missingFeatures.length;

    let matchType: MatchResult["match_type"] = "none";
    let score = 0;
    const reasons: string[] = [];

    if (audienceSim >= 0.2 || overallSim >= 0.15) {
      matchType = "same_audience";
      reasons.push(`совпадение целевой аудитории (${(audienceSim * 100).toFixed(0)}%)`);
      score = Math.max(score, audienceSim + overallSim / 2);
    }
    if (coveredFeatures >= 1 && missingFeatures.length >= 1 && overallSim >= 0.08) {
      if (matchType === "none") matchType = "feature_add";
      else if (missingFeatures.length >= 2) matchType = "feature_add";
      reasons.push(
        coveredFeatures > 0
          ? `${coveredFeatures} функци(я/й) проекта пересекаются, ${missingFeatures.length} ф. продукта отсутствуют`
          : ""
      );
      score = Math.max(score, 0.3 + Math.min(0.4, missingFeatures.length * 0.1) + overallSim);
    }
    if (overallSim >= 0.35 && coveredFeatures >= 2) {
      matchType = "competitor";
      reasons.push("сильное пересечение функций — потенциальный конкурент/источник механик");
      score = Math.max(score, overallSim);
    }

    if (matchType === "none" || reasons.length === 0) continue;

    const recommended = missingFeatures[0]?.featureRu ?? product.features[0]?.featureRu ?? product.coreMechanic;
    const effort = effortText(product.adaptationScore);
    const confidence: MatchResult["confidence"] =
      score >= 0.45 && product.adaptationScore >= 3 ? "high" : score >= 0.25 ? "medium" : "low";

    const res: MatchResult = {
      user_project_id: project.id,
      match_type: matchType,
      reason: `${project.name}: ${reasons.filter(Boolean).join("; ")}.`,
      recommended_feature: recommended,
      estimated_effort: effort,
      match_score: Math.round(Math.min(1, score) * 100) / 100,
      confidence,
    };
    if (!best || res.match_score > best.match_score) best = res;
  }
  if (!best) {
    return {
      user_project_id: projects[0]?.id ?? 0,
      match_type: "none",
      reason: "Пересечений с описанием проекта не найдено.",
      recommended_feature: "",
      estimated_effort: "",
      match_score: 0,
      confidence: "low",
    };
  }
  return best;
}

export function parseProject(row: { id: number; name: string; description: string; target_users_json: string; existing_features_json: string; technical_stack: string; constraints: string }): ProjectForMatch {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    targetUsers: safeJsonParse<string[]>(row.target_users_json, []),
    existingFeatures: safeJsonParse<string[]>(row.existing_features_json, []),
    technicalStack: row.technical_stack,
    constraints: row.constraints,
  };
}
