// Детерминированный скоринг (раздел 7 ТЗ). Все оценки 0..5.
// Формула итога и веса — с версией; пересчёт воспроизводим.

import type { EvidenceRow, ScoringWeights, SubScores } from "../types";

export const DEFAULT_WEIGHTS: ScoringWeights = {
  demand: 0.3,
  monetization: 0.25,
  adaptation: 0.25,
  novelty: 0.1,
  evidence: 0.1,
};

export function scoreVersionOf(w: ScoringWeights): string {
  const p = (x: number) => Math.round(x * 100);
  return `v1-d${p(w.demand)}-m${p(w.monetization)}-a${p(w.adaptation)}-n${p(w.novelty)}-e${p(w.evidence)}`;
}

export function computeOverall(sub: Omit<SubScores, "explanations">, w: ScoringWeights): number {
  const raw =
    sub.demand * w.demand +
    sub.monetization * w.monetization +
    sub.adaptation * w.adaptation +
    sub.novelty * w.novelty +
    sub.evidence * w.evidence;
  return Math.round(raw * 100) / 100;
}

export function clamp5(x: number): number {
  return Math.max(0, Math.min(5, Math.round(x * 2) / 2));
}

export interface ScoreInput {
  independentSources: number; // число независимых упоминаний (product_sources + источники)
  hasPricing: boolean;
  monetizationModel: string;
  paidUsersEvidence: number; // число подтверждений платных пользователей/покупок
  recurringRevenueEvidence: number;
  reviewsCount: number;
  stars: number | null;
  installs: number | null;
  trafficMonthly: number | null;
  freshSignals: number; // сигналы за последние 60 дней
  isExtensionOrModule: boolean; // расширение/плагин/модуль — легко встроить
  adaptationEstDays: number | null; // оценка трудозатрат из анализа
  distinctMechanic: boolean; // есть ли понятная переносимая механика
  viralMechanic: boolean;
  evidenceRows: Pick<EvidenceRow, "evidence_type" | "reliability" | "observed_at">[];
  claimedRevenueUnverified: boolean;
}

const RECENT_DAYS = 60;

function isFresh(observedAt: string): boolean {
  const t = Date.parse(observedAt.replace(" ", "T") + "Z");
  if (Number.isNaN(t)) return false;
  return Date.now() - t < RECENT_DAYS * 86400_000;
}

/**
 * Вывод пяти оценок из признаков. Каждая оценка сопровождается объяснением
 * (требование прозрачности, раздел 15 ТЗ).
 */
export function deriveSubScores(input: ScoreInput, w: ScoringWeights = DEFAULT_WEIGHTS): SubScores {
  const explanations: Record<string, string> = {};

  // --- Demand ---
  let demand = 0;
  const dNotes: string[] = [];
  if (input.independentSources >= 1) demand += 1;
  if (input.independentSources >= 2) { demand += 1; dNotes.push(`≥2 независимых источника`); }
  if (input.independentSources >= 3) { demand += 1; dNotes.push(`≥3 независимых сигнала`); }
  if (
    (input.stars ?? 0) > 100 ||
    (input.installs ?? 0) > 1000 ||
    (input.trafficMonthly ?? 0) > 10000
  ) { demand += 1; dNotes.push("есть заметная аудитория/использование"); }
  if (input.reviewsCount >= 10) { demand += 1; dNotes.push(`отзывы: ${input.reviewsCount}`); }
  if (input.freshSignals >= 2) { demand += 1; dNotes.push("стабильная свежая активность"); }
  demand = clamp5(demand);
  explanations.demand =
    dNotes.length > 0
      ? `Сигналы спроса: ${dNotes.join("; ")}.`
      : input.independentSources === 1
        ? "Единичное упоминание, независимых сигналов мало."
        : "Сигналов спроса не найдено.";

  // --- Monetization ---
  let monetization = 0;
  const m = input.monetizationModel;
  if (m === "subscription" || m === "usage_based" || m === "paid_license") monetization = 3;
  else if (m === "freemium" || m === "paid_per_use") monetization = 2;
  else if (m === "commission") monetization = 3;
  else if (m === "ads" || m === "donation") monetization = 1;
  if (input.hasPricing && monetization < 2) monetization = 2;
  if (monetization < 3 && input.paidUsersEvidence > 0) monetization = 3;
  if (monetization <= 4 && (input.recurringRevenueEvidence >= 1 || (m === "subscription" && input.paidUsersEvidence > 0))) monetization = 4;
  if (input.recurringRevenueEvidence >= 2) monetization = 5;
  explanations.monetization =
    monetization === 0
      ? "Способ оплаты не найден."
      : monetization === 1
        ? "Только реклама или донаты без подтверждения."
        : monetization === 2
          ? "Есть тариф, но подтверждений оплат не найдено."
          : monetization === 3
            ? "Есть признаки платных пользователей/покупок."
            : monetization === 4
              ? "Понятная повторяемая модель оплаты."
              : "Несколько подтверждений регулярной выручки.";

  // --- Adaptation ---
  let adaptation: number;
  if (input.adaptationEstDays != null) {
    const d = input.adaptationEstDays;
    adaptation = d <= 3 ? 5 : d <= 7 ? 4 : d <= 21 ? 3 : d <= 60 ? 2 : 1;
    explanations.adaptation = `Оценка трудозатрат ≈ ${d} дн. → ${adaptation}/5.`;
  } else {
    adaptation = input.isExtensionOrModule ? 4 : 2;
    explanations.adaptation = input.isExtensionOrModule
      ? "Продукт — расширение/модуль, встраивается без отдельной платформы."
      : "Требует значимой самостоятельной платформы; отдельная оценка трудозатрат недоступна.";
  }

  // --- Novelty (полезность механики, не оригинальность) ---
  let novelty = 1;
  if (input.distinctMechanic) novelty = 3;
  if (input.distinctMechanic && input.viralMechanic) novelty = 5;
  explanations.novelty = input.viralMechanic
    ? "Механика даёт самостоятельный рост (сетевой/вирусный эффект) — переносима на другие рынки."
    : input.distinctMechanic
      ? "Есть понятное продуктовое решение, переносимое в другой проект."
      : "Механика не выделена — полезность для переноса низкая.";

  // --- Evidence ---
  const rows = input.evidenceRows;
  let evidence = 0;
  if (rows.length > 0) {
    const independentTypes = new Set(rows.map((r) => r.evidence_type));
    const fresh = rows.filter((r) => isFresh(r.observed_at)).length;
    const claimedOnly = rows.every((r) => r.evidence_type === "revenue_claim" || r.evidence_type === "pricing");
    const avgRel = rows.reduce((s, r) => s + Math.max(0, Math.min(1, r.reliability)), 0) / rows.length;
    evidence = clamp5(
      Math.min(2, rows.length / 2) +
        Math.min(1.5, independentTypes.size) +
        Math.min(1, fresh / 2) +
        avgRel * 1.5 -
        (claimedOnly && input.claimedRevenueUnverified ? 1 : 0)
    );
    explanations.evidence = `${rows.length} показател(я), типов: ${independentTypes.size}, средняя достоверность ${avgRel.toFixed(2)}${input.claimedRevenueUnverified && claimedOnly ? "; заявленный доход не подтверждён независимым источником" : ""}.`;
  } else {
    explanations.evidence = "Проверяемых показателей нет — только заявления автора, если они есть.";
  }

  const sub = { demand, monetization, adaptation, novelty, evidence };
  return { ...sub, explanations };
}
