// Тесты адаптеров источников (чистые функции, без сети).
import { describe, it, expect } from "vitest";
import { algoliaHitsToItems } from "../src/pipeline/adapters";

describe("algoliaHitsToItems (Hacker News)", () => {
  const hit = {
    objectID: "12345",
    title: "Show HN: A Chinese batch image tool",
    url: "https://example.com/tool",
    story_text: "<p>Interesting tool</p>",
    points: 42,
    num_comments: 17,
    created_at: "2026-11-20T08:00:00.000Z",
    author: "pg_fan",
  };

  it("превращает попадания в записи с URL, заголовком и метриками", () => {
    const items = algoliaHitsToItems([hit]);
    expect(items).toHaveLength(1);
    const first = items[0]!;
    expect(first.url).toBe("https://example.com/tool");
    expect(first.title).toBe("Show HN: A Chinese batch image tool");
    expect(first.published_at).toMatch(/^2026-11-20 /);
    expect(first.metadata).toMatchObject({ hn: true, points: 42, num_comments: 17 });
  });

  it("метрики и ссылка на обсуждение попадают в raw_text", () => {
    const first = algoliaHitsToItems([hit])[0]!;
    expect(first.raw_text).toContain("Точки: 42");
    expect(first.raw_text).toContain("Комментарии: 17");
    expect(first.raw_text).toContain("https://news.ycombinator.com/item?id=12345");
    expect(first.raw_text).toContain("Interesting tool");
  });

  it("без URL использует ссылку на обсуждение HN", () => {
    const first = algoliaHitsToItems([{ ...hit, url: null }])[0]!;
    expect(first.url).toBe("https://news.ycombinator.com/item?id=12345");
  });

  it("пропускает записи без objectID и без содержимого", () => {
    const items = algoliaHitsToItems([
      { title: "нет id" },
      { objectID: "1" },
      { objectID: "2", title: "", story_text: null },
      { objectID: "3", title: "ok" },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("ok");
  });

  it("HTML в story_text очищается до текста", () => {
    const first = algoliaHitsToItems([{ ...hit, story_text: "<p>Hello <b>world</b></p>" }])[0]!;
    expect(first.raw_text).toContain("Hello world");
    expect(first.raw_text).not.toContain("<p>");
  });
});
