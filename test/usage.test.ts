// Тесты учёта расходов LLM: стоимость запроса (чистая функция).
import { describe, it, expect } from "vitest";
import { costUsd, DEFAULT_PRICES } from "../src/pipeline/usage";

describe("costUsd", () => {
  const p = { input1m: 0.27, cacheHit1m: 0.07, output1m: 1.1 };

  it("считает по обычной формуле без кеша", () => {
    // 1M входа + 1M выхода = 0.27 + 1.10
    expect(costUsd({ promptTokens: 1_000_000, completionTokens: 1_000_000 }, p)).toBeCloseTo(1.37, 6);
    // 1000 входовых + 500 выходовых токенов
    const c = costUsd({ promptTokens: 1000, completionTokens: 500 }, p);
    expect(c).toBeCloseTo((1000 / 1e6) * 0.27 + (500 / 1e6) * 1.1, 6);
  });

  it("учитывает скидку кеша DeepSeek", () => {
    // 1M из кеша по 0.07 + 0 остальных по 0.27 + 0 выхода
    expect(costUsd({ promptTokens: 1_000_000, completionTokens: 0, cacheHitTokens: 1_000_000 }, p)).toBeCloseTo(0.07, 6);
    // половина из кеша, половина обычного входа
    const c = costUsd({ promptTokens: 1_000_000, completionTokens: 0, cacheHitTokens: 500_000 }, p);
    expect(c).toBeCloseTo(0.5 * 0.07 + 0.5 * 0.27, 6);
  });

  it("кеш-токены ограничены prompt_tokens", () => {
    const c = costUsd({ promptTokens: 100, completionTokens: 0, cacheHitTokens: 999_999 }, p);
    expect(c).toBeCloseTo((100 / 1e6) * 0.07, 6);
  });

  it("ноль при пустом запросе и отрицательные значения отсекаются", () => {
    expect(costUsd({ promptTokens: 0, completionTokens: 0 }, p)).toBe(0);
    expect(costUsd({ promptTokens: -5, completionTokens: -5 }, p)).toBe(0);
  });

  it("округляется до 0.000001 USD", () => {
    const c = costUsd({ promptTokens: 12345, completionTokens: 6789 }, p);
    expect(Number.isInteger(c * 1e6)).toBe(true);
  });

  it("дефолты цен соответствуют deepseek-chat", () => {
    expect(DEFAULT_PRICES).toEqual({ input1m: 0.27, cacheHit1m: 0.07, output1m: 1.1 });
  });
});
