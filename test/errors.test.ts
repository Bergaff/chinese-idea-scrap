// Тесты обработки ошибок (раздел 19 ТЗ): JSON-валидация LLM-ответов,
// извлечение JSON из свободного текста, ретраи очереди, сопоставление.
import { describe, it, expect } from "vitest";
import {
  extractJson,
  validateAgainstSchema,
  ANALYSIS_SCHEMA,
  TRANSLATION_SCHEMA,
} from "../src/pipeline/llm";
import { tokenize, matchProductToProjects } from "../src/pipeline/match";
import { failJob } from "../src/queue/jobs";
import type { Env } from "../src/types";

describe("extractJson", () => {
  it("извлекает JSON из fenced-блока", () => {
    const text = "Вот результат:\n```json\n{\"a\": 1}\n```\nГотово.";
    expect(extractJson(text)).toEqual({ a: 1 });
  });

  it("извлекает JSON из свободного текста", () => {
    expect(extractJson('Ответ: {"x": [1,2]} конец')).toEqual({ x: [1, 2] });
  });

  it("бросает ошибку, если JSON нет", () => {
    expect(() => extractJson("просто текст без json")).toThrow();
  });

  it("бросает ошибку на битом JSON", () => {
    expect(() => extractJson('{"a": ')).toThrow();
  });
});

describe("validateAgainstSchema", () => {
  it("валидный анализ проходит", () => {
    const data = {
      product_name_original: "图速批量处理",
      category: "AI-инструменты",
      problem: "ручная обработка",
      solution: "пакетный конвейер",
      features: [{ original: "批量压缩", ru: "пакетное сжатие", type: "core" }],
      confidence: 0.8,
    };
    expect(validateAgainstSchema(data, ANALYSIS_SCHEMA)).toEqual([]);
  });

  it("отсутствующее обязательное поле — ошибка", () => {
    const errors = validateAgainstSchema({ category: "SaaS" }, ANALYSIS_SCHEMA);
    expect(errors.some((e) => e.includes("product_name_original"))).toBe(true);
  });

  it("неверный тип поля — ошибка", () => {
    const errors = validateAgainstSchema(
      { product_name_original: "X", category: "SaaS", problem: "p", solution: "s", features: "не массив" },
      ANALYSIS_SCHEMA
    );
    expect(errors.length).toBeGreaterThan(0);
  });

  it("confidence вне 0..1 — ошибка", () => {
    const errors = validateAgainstSchema(
      { product_name_original: "X", category: "SaaS", problem: "p", solution: "s", features: [], confidence: 2 },
      ANALYSIS_SCHEMA
    );
    expect(errors.some((e) => e.includes("confidence"))).toBe(true);
  });

  it("перевод: пустой literal_translation — ошибка", () => {
    const errors = validateAgainstSchema({ literal_translation: "", normalized_meaning: "смысл" }, TRANSLATION_SCHEMA);
    expect(errors.length).toBeGreaterThan(0);
  });

  it("перевод: валидный ответ проходит", () => {
    const errors = validateAgainstSchema(
      { literal_translation: "перевод", normalized_meaning: "смысл", translation_confidence: 0.9, ambiguous_terms: [] },
      TRANSLATION_SCHEMA
    );
    expect(errors).toEqual([]);
  });

  it("корень не объект — ошибка", () => {
    expect(validateAgainstSchema([1, 2], ANALYSIS_SCHEMA).length).toBeGreaterThan(0);
    expect(validateAgainstSchema(null, ANALYSIS_SCHEMA).length).toBeGreaterThan(0);
  });
});

describe("tokenize", () => {
  it("русские слова стемятся и фильтруются", () => {
    const tokens = tokenize("Обработка изображений для дизайнеров");
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens).not.toContain("для");
  });

  it("китайские символы — биграммы", () => {
    const tokens = tokenize("批量处理图片");
    expect(tokens).toContain("批量");
    expect(tokens).toContain("处理");
  });
});

describe("matchProductToProjects", () => {
  const project = {
    id: 1,
    name: "Сервис обработки изображений",
    description: "Облачная обработка изображений: ресайз, сжатие, конвертация форматов",
    targetUsers: ["дизайнеры", "e-commerce"],
    existingFeatures: ["пакетная обработка", "конвертация форматов"],
    technicalStack: "Cloudflare Workers + R2",
    constraints: "",
  };
  const product = {
    id: 1,
    nameRu: "图速 — пакетная обработка изображений",
    category: "AI-инструменты",
    targetUsers: ["дизайнеры", "e-commerce"],
    features: [{ featureRu: "Пакетное сжатие", featureType: "core" }],
    coreMechanic: "очередь задач с пресетами",
    problem: "ручное сжатие изображений",
    adaptationScore: 4,
  };

  it("совпадающая аудитория даёт match_type feature_add или same_audience", () => {
    const m = matchProductToProjects(product, [project]);
    expect(["feature_add", "same_audience"]).toContain(m.match_type);
    expect(m.match_score).toBeGreaterThan(0);
    expect(m.reason.length).toBeGreaterThan(0);
  });

  it("несвязанный продукт — none", () => {
    const unrelated = {
      ...product,
      targetUsers: ["астрономы-любители"],
      features: [{ featureRu: "Карта звёздного неба", featureType: "core" }],
      problem: "поиск объектов глубокого космоса",
      coreMechanic: "каталог звёзд",
    };
    const m = matchProductToProjects(unrelated, [project]);
    expect(m.match_type).toBe("none");
  });

  it("пустой список проектов — none", () => {
    const m = matchProductToProjects(product, []);
    expect(m.match_type).toBe("none");
  });
});

// --- Минимальный фейк D1 для тестов очереди ---
type JobRec = { id: number; attempts: number; max_attempts: number; status: string; run_after: string; error_message: string | null };

function fakeEnv(jobs: JobRec[]): Env {
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async run() {
              if (sql.includes("UPDATE jobs SET status=?")) {
                const [status, attempts, runAfter, , error, , id] = args as [string, number, string, string, string, string, number];
                const job = jobs.find((j) => j.id === id);
                if (job) { job.status = status; job.attempts = attempts; job.run_after = runAfter; job.error_message = error; }
              }
              return { meta: { last_row_id: 0 } };
            },
            async first() {
              if (sql.includes("SELECT attempts, max_attempts FROM jobs")) {
                const [id] = args as [number];
                const job = jobs.find((j) => j.id === id);
                return job ? { attempts: job.attempts, max_attempts: job.max_attempts } : null;
              }
              return null;
            },
            async all() { return { results: [] }; },
          };
        },
      };
    },
    async batch() { return []; },
  };
  return { DB: db } as unknown as Env;
}

describe("failJob — экспоненциальный backoff и лимит попыток", () => {
  it("первая неудача — retry с задержкой 2^1 минут", async () => {
    const jobs: JobRec[] = [{ id: 1, attempts: 0, max_attempts: 3, status: "running", run_after: "", error_message: null }];
    const before = Date.now();
    const status = await failJob(fakeEnv(jobs), 1, "HTTP 503");
    expect(status).toBe("retry");
    expect(jobs[0]!.attempts).toBe(1);
    const runAfter = Date.parse(jobs[0]!.run_after.replace(" ", "T") + "Z");
    expect(runAfter - before).toBeGreaterThan(90_000); // ~2 минуты
    expect(runAfter - before).toBeLessThan(180_000);
  });

  it("исчерпание попыток — окончательный failed", async () => {
    const jobs: JobRec[] = [{ id: 1, attempts: 2, max_attempts: 3, status: "running", run_after: "", error_message: null }];
    const status = await failJob(fakeEnv(jobs), 1, "HTTP 503");
    expect(status).toBe("failed");
    expect(jobs[0]!.attempts).toBe(3);
  });

  it("ошибка сохраняется в задаче", async () => {
    const jobs: JobRec[] = [{ id: 1, attempts: 0, max_attempts: 3, status: "running", run_after: "", error_message: null }];
    await failJob(fakeEnv(jobs), 1, "timeout после 15с");
    expect(jobs[0]!.error_message).toBe("timeout после 15с");
  });
});
