// Тесты скоринга (разделы 7, 19 ТЗ): формула, версия, вывод оценок из признаков.
import { describe, it, expect } from "vitest";
import {
  DEFAULT_WEIGHTS,
  scoreVersionOf,
  computeOverall,
  clamp5,
  deriveSubScores,
  type ScoreInput,
} from "../src/pipeline/score";

function baseInput(overrides: Partial<ScoreInput> = {}): ScoreInput {
  return {
    independentSources: 0,
    hasPricing: false,
    monetizationModel: "unknown",
    paidUsersEvidence: 0,
    recurringRevenueEvidence: 0,
    reviewsCount: 0,
    stars: null,
    installs: null,
    trafficMonthly: null,
    freshSignals: 0,
    isExtensionOrModule: false,
    adaptationEstDays: null,
    distinctMechanic: false,
    viralMechanic: false,
    evidenceRows: [],
    claimedRevenueUnverified: false,
    ...overrides,
  };
}

describe("scoreVersionOf", () => {
  it("формирует версию по весам", () => {
    expect(scoreVersionOf(DEFAULT_WEIGHTS)).toBe("v1-d30-m25-a25-n10-e10");
  });

  it("меняется при изменении весов", () => {
    const v = scoreVersionOf({ ...DEFAULT_WEIGHTS, demand: 0.4 });
    expect(v).not.toBe(scoreVersionOf(DEFAULT_WEIGHTS));
    expect(v).toContain("d40");
  });
});

describe("computeOverall", () => {
  it("применяет формулу 0.30/0.25/0.25/0.10/0.10", () => {
    // 4*0.30 + 3*0.25 + 5*0.25 + 2*0.10 + 1*0.10 = 1.2+0.75+1.25+0.2+0.1 = 3.5
    expect(computeOverall({ demand: 4, monetization: 3, adaptation: 5, novelty: 2, evidence: 1 }, DEFAULT_WEIGHTS)).toBe(3.5);
  });

  it("все пятёрки — 5", () => {
    expect(computeOverall({ demand: 5, monetization: 5, adaptation: 5, novelty: 5, evidence: 5 }, DEFAULT_WEIGHTS)).toBe(5);
  });

  it("все нули — 0", () => {
    expect(computeOverall({ demand: 0, monetization: 0, adaptation: 0, novelty: 0, evidence: 0 }, DEFAULT_WEIGHTS)).toBe(0);
  });

  it("детерминирован: повторный вызов даёт тот же результат", () => {
    const sub = { demand: 3, monetization: 2, adaptation: 4, novelty: 1, evidence: 2 };
    expect(computeOverall(sub, DEFAULT_WEIGHTS)).toBe(computeOverall(sub, DEFAULT_WEIGHTS));
  });
});

describe("clamp5", () => {
  it("ограничивает диапазон 0..5", () => {
    expect(clamp5(-3)).toBe(0);
    expect(clamp5(9)).toBe(5);
    expect(clamp5(3)).toBe(3);
  });
});

describe("deriveSubScores — спрос", () => {
  it("нет сигналов — 0", () => {
    expect(deriveSubScores(baseInput()).demand).toBe(0);
  });

  it("единичное упоминание — 1", () => {
    expect(deriveSubScores(baseInput({ independentSources: 1 })).demand).toBe(1);
  });

  it("несколько независимых сигналов + аудитория + отзывы + свежесть — 5", () => {
    const s = deriveSubScores(baseInput({
      independentSources: 3,
      stars: 5000,
      reviewsCount: 50,
      freshSignals: 3,
    }));
    expect(s.demand).toBe(5);
  });
});

describe("deriveSubScores — монетизация", () => {
  it("нет способа оплаты — 0", () => {
    expect(deriveSubScores(baseInput()).monetization).toBe(0);
  });

  it("реклама без подтверждений — 1", () => {
    expect(deriveSubScores(baseInput({ monetizationModel: "ads" })).monetization).toBe(1);
  });

  it("подписка с платными пользователями — 4", () => {
    expect(deriveSubScores(baseInput({ monetizationModel: "subscription", paidUsersEvidence: 2 })).monetization).toBe(4);
  });

  it("несколько подтверждений регулярной выручки — 5", () => {
    expect(deriveSubScores(baseInput({ monetizationModel: "subscription", recurringRevenueEvidence: 2 })).monetization).toBe(5);
  });

  it("заявленный доход без подтверждения не даёт 5", () => {
    const s = deriveSubScores(baseInput({
      monetizationModel: "subscription",
      evidenceRows: [{ evidence_type: "revenue_claim", reliability: 0.3, observed_at: new Date().toISOString() }],
      claimedRevenueUnverified: true,
    }));
    expect(s.monetization).toBeLessThan(5);
  });
});

describe("deriveSubScores — адаптация", () => {
  it("оценка трудозатрат 2 дня — 5", () => {
    expect(deriveSubScores(baseInput({ adaptationEstDays: 2 })).adaptation).toBe(5);
  });

  it("оценка трудозатрат 14 дней — 3", () => {
    expect(deriveSubScores(baseInput({ adaptationEstDays: 14 })).adaptation).toBe(3);
  });

  it("расширение без оценки трудозатрат — 4", () => {
    expect(deriveSubScores(baseInput({ isExtensionOrModule: true })).adaptation).toBe(4);
  });

  it("отдельная платформа без оценки — 2", () => {
    expect(deriveSubScores(baseInput()).adaptation).toBe(2);
  });
});

describe("deriveSubScores — новизна и достоверность", () => {
  it("нет механики — новизна 1", () => {
    expect(deriveSubScores(baseInput()).novelty).toBe(1);
  });

  it("отличимая механика — 3; вирусная — 5", () => {
    expect(deriveSubScores(baseInput({ distinctMechanic: true })).novelty).toBe(3);
    expect(deriveSubScores(baseInput({ distinctMechanic: true, viralMechanic: true })).novelty).toBe(5);
  });

  it("нет evidence — достоверность 0", () => {
    expect(deriveSubScores(baseInput()).evidence).toBe(0);
  });

  it("несколько свежих независимых evidence — высокая достоверность", () => {
    const now = new Date().toISOString();
    const s = deriveSubScores(baseInput({
      evidenceRows: [
        { evidence_type: "stars", reliability: 1, observed_at: now },
        { evidence_type: "installs", reliability: 0.8, observed_at: now },
        { evidence_type: "reviews", reliability: 0.8, observed_at: now },
        { evidence_type: "traffic", reliability: 0.6, observed_at: now },
      ],
    }));
    expect(s.evidence).toBeGreaterThanOrEqual(3);
  });

  it("только заявленный доход — достоверность снижена", () => {
    const now = new Date().toISOString();
    const s = deriveSubScores(baseInput({
      evidenceRows: [{ evidence_type: "revenue_claim", reliability: 0.3, observed_at: now }],
      claimedRevenueUnverified: true,
    }));
    expect(s.evidence).toBeLessThanOrEqual(2);
  });
});

describe("deriveSubScores — объяснения", () => {
  it("каждая ось имеет объяснение", () => {
    const s = deriveSubScores(baseInput({ independentSources: 2, monetizationModel: "freemium" }));
    for (const k of ["demand", "monetization", "adaptation", "novelty", "evidence"] as const) {
      expect(typeof s.explanations[k]).toBe("string");
      expect(s.explanations[k]!.length).toBeGreaterThan(0);
    }
  });
});
