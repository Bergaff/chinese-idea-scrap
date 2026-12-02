// Тесты визуализаций: цепочки «сигнал → возможность» и динамика категорий.
import { describe, it, expect } from "vitest";
import { buildOpportunityChains, chainsFromRows } from "../src/ui/charts";
import { mergeCategoryDynamics } from "../src/report/monthly";

describe("buildOpportunityChains", () => {
  const full = {
    name: "Тестовый продукт",
    complaints: ["Слишком долго обрабатывать 100 изображений"],
    requested: ["Пакетная обработка"],
    adaptations: ["Добавить batch-mode в ваш сервис"],
    pricing: ["Pro 29¥"],
    monetization: "subscription",
  };

  it("собирает цепочку из 4 шагов при полных данных", () => {
    const chains = buildOpportunityChains([full]);
    expect(chains).toHaveLength(1);
    expect(chains[0]!.product).toBe("Тестовый продукт");
    expect(chains[0]!.steps).toEqual([
      "Слишком долго обрабатывать 100 изображений",
      "Пакетная обработка",
      "Добавить batch-mode в ваш сервис",
      "Pro 29¥",
    ]);
  });

  it("использует запрос функции как сигнал, если жалобы нет", () => {
    const chains = buildOpportunityChains([{ ...full, complaints: [] }]);
    expect(chains[0]!.steps[0]).toBe("Пакетная обработка");
  });

  it("пропускает карточки без доработки или без сигнала", () => {
    const chains = buildOpportunityChains([
      { ...full, adaptations: [] },
      { ...full, complaints: [], requested: [] },
    ]);
    expect(chains).toHaveLength(0);
  });

  it("при отсутствии тарифа берёт модель монетизации, иначе — «не определена»", () => {
    const withModel = buildOpportunityChains([{ ...full, pricing: [] }]);
    expect(withModel[0]!.steps[3]).toBe("subscription");
    const bare = buildOpportunityChains([{ ...full, pricing: [], monetization: "" }]);
    expect(bare[0]!.steps[3]).toBe("не определена");
  });

  it("ограничивает количество цепочек", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ ...full, name: `P${i}` }));
    expect(buildOpportunityChains(many, 3)).toHaveLength(3);
  });
});

describe("chainsFromRows", () => {
  it("парсит JSON-поля строк products", () => {
    const rows = [
      {
        name_ru: "图速",
        complaints_json: '["Долго"]',
        requested_features_json: '["Батч"]',
        adaptation_opportunities_json: '["Добавить батч"]',
        pricing_json: '[{"plan":"Pro","price":"29","currency":"¥"}]',
        monetization_model: "subscription",
      },
    ];
    const chains = chainsFromRows(rows);
    expect(chains).toHaveLength(1);
    expect(chains[0]!.steps[3]).toBe("Pro 29¥");
  });

  it("переживает битый JSON", () => {
    const chains = chainsFromRows([{ name_ru: "x", complaints_json: "{oops", adaptation_opportunities_json: "[]" }]);
    expect(chains).toHaveLength(0);
  });
});

describe("mergeCategoryDynamics", () => {
  it("считает дельту для общих категорий", () => {
    const rows = mergeCategoryDynamics(
      [
        { label: "AI", value: 11 },
        { label: "SaaS", value: 6 },
      ],
      [
        { label: "AI", value: 4 },
        { label: "SaaS", value: 8 },
      ]
    );
    expect(rows).toHaveLength(2);
    const ai = rows.find((r) => r.label === "AI")!;
    expect(ai.delta).toBe(7);
    const saas = rows.find((r) => r.label === "SaaS")!;
    expect(saas.delta).toBe(-2);
  });

  it("категория только из прошлого периода получает отрицательную дельту", () => {
    const rows = mergeCategoryDynamics([], [{ label: "Старая", value: 3 }]);
    expect(rows).toEqual([{ label: "Старая", current: 0, previous: 3, delta: -3 }]);
  });

  it("сортирует по текущему периоду", () => {
    const rows = mergeCategoryDynamics(
      [
        { label: "Малая", value: 1 },
        { label: "Большая", value: 9 },
      ],
      []
    );
    expect(rows[0]!.label).toBe("Большая");
  });
});
