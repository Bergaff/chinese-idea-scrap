// Тесты дедупликации и нормализации (разделы 5.2, 19 ТЗ).
import { describe, it, expect } from "vitest";
import {
  canonicalizeUrl,
  domainOf,
  contentHash,
  bigramSimilarity,
  dedupDecision,
  safeJsonParse,
} from "../src/pipeline/normalize";

describe("canonicalizeUrl", () => {
  it("убирает tracking-параметры", () => {
    expect(canonicalizeUrl("https://example.com/page?utm_source=wechat&fbclid=abc&id=5")).toBe(
      "https://example.com/page?id=5"
    );
  });

  it("убирает фрагмент и приводит хост к нижнему регистру", () => {
    expect(canonicalizeUrl("https://WWW.Example.COM/path#section")).toBe("https://www.example.com/path");
  });

  it("сортирует параметры", () => {
    expect(canonicalizeUrl("https://example.com/?b=2&a=1")).toBe("https://example.com/?a=1&b=2");
  });

  it("убирает /index.html", () => {
    expect(canonicalizeUrl("https://example.com/index.html")).toBe("https://example.com/");
  });

  it("невалидный URL возвращает как есть", () => {
    expect(canonicalizeUrl("не url")).toBe("не url");
  });
});

describe("domainOf", () => {
  it("извлекает домен без www", () => {
    expect(domainOf("https://www.example.com/x")).toBe("example.com");
    expect(domainOf("https://example.com")).toBe("example.com");
  });

  it("невалидный URL — пустая строка", () => {
    expect(domainOf("not a url")).toBe("");
  });
});

describe("contentHash", () => {
  it("детерминирован и нечувствителен к пробелам/регистру", async () => {
    const a = await contentHash("Hello   World");
    const b = await contentHash("hello world");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("разный текст — разный хеш", async () => {
    expect(await contentHash("текст один")).not.toBe(await contentHash("текст два"));
  });
});

describe("bigramSimilarity", () => {
  it("идентичные строки — 1", () => {
    expect(bigramSimilarity("图速批量处理", "图速批量处理")).toBe(1);
  });

  it("непохожие строки — близко к 0", () => {
    expect(bigramSimilarity("图速批量处理", "完全不同的内容")).toBeLessThan(0.3);
  });

  it("похожие названия — выше порога 0.82", () => {
    // Репост с минимальным изменением названия (добавлен один иероглиф)
    expect(bigramSimilarity("图速批量处理图片工具", "图速批量处理图片工具版")).toBeGreaterThanOrEqual(0.82);
  });

  it("одинаковое название с разной пунктуацией — 1", () => {
    expect(bigramSimilarity("图速批量处理", "图速批量处理！")).toBe(1);
  });

  it("пустые строки — 0", () => {
    expect(bigramSimilarity("", "")).toBe(0);
  });
});

describe("dedupDecision", () => {
  const existing = [
    { id: 1, canonicalUrl: "https://tushu.app/", contentHash: "hash1", title: "图速批量处理图片工具", dedupGroupId: "g1" },
  ];

  it("одинаковый canonical URL — дубликат", () => {
    const d = dedupDecision({ canonicalUrl: "https://tushu.app/", contentHash: "other", title: "Другое" }, existing);
    expect(d.isDuplicate).toBe(true);
    expect(d.duplicateOfId).toBe(1);
  });

  it("одинаковый content hash — дубликат", () => {
    const d = dedupDecision({ canonicalUrl: "https://other.cn/a", contentHash: "hash1", title: "Другое" }, existing);
    expect(d.isDuplicate).toBe(true);
    expect(d.duplicateOfId).toBe(1);
  });

  it("одинаковый домен и сходное название — дубликат", () => {
    const d = dedupDecision({ canonicalUrl: "https://tushu.app/tool", contentHash: "x", title: "图速批量处理图片工具版" }, existing);
    expect(d.isDuplicate).toBe(true);
    expect(d.duplicateOfId).toBe(1);
  });

  it("новый продукт — не дубликат", () => {
    const d = dedupDecision({ canonicalUrl: "https://new.cn/", contentHash: "newhash", title: "Новый продукт" }, existing);
    expect(d.isDuplicate).toBe(false);
    expect(d.duplicateOfId).toBeNull();
  });

  it("пустой список — новая группа", () => {
    const d = dedupDecision({ canonicalUrl: "https://a.cn/", contentHash: "abc123", title: "A" }, []);
    expect(d.isDuplicate).toBe(false);
    expect(d.dedupGroupId).toBe("gh-abc123");
  });
});

describe("safeJsonParse", () => {
  it("парсит валидный JSON", () => {
    expect(safeJsonParse('{"a":1}', {})).toEqual({ a: 1 });
  });

  it("возвращает fallback на битом JSON", () => {
    expect(safeJsonParse("{broken", { x: 1 })).toEqual({ x: 1 });
  });

  it("возвращает fallback на null/undefined", () => {
    expect(safeJsonParse(null, [])).toEqual([]);
    expect(safeJsonParse(undefined, "d")).toBe("d");
  });
});
