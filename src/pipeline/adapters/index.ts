// Адаптеры источников (раздел 4 ТЗ). Каждый адаптер возвращает список записей.
// Новый адаптер добавляется в registry (см. docs/ADAPTERS.md).

import { XMLParser } from "fast-xml-parser";
import { fetchSafe } from "../../http/fetchSafe";
import { htmlToText } from "../extract";
import type { CollectItem } from "../../types";

export interface AdapterFetchResult {
  items: CollectItem[];
  errors: string[];
}

export interface SourceAdapter {
  name: string;
  sourceTypes: string[];
  /** Собрать новые записи из источника. */
  fetch(base: string, opts?: { githubToken?: string }): Promise<AdapterFetchResult>;
}

// ---------- RSS / Atom ----------

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
});

interface FeedEntry {
  title?: unknown;
  link?: unknown;
  pubDate?: unknown;
  published?: unknown;
  updated?: unknown;
  author?: unknown;
  description?: unknown;
  summary?: unknown;
  content?: unknown;
}

function asArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

function stripHtml(s: string): string {
  return htmlToText(s);
}

function firstString(...vals: unknown[]): string {
  for (const v of vals) if (typeof v === "string" && v.trim()) return v;
  return "";
}

function entryToItem(e: FeedEntry, feedTitle: string): CollectItem | null {
  let link = "";
  if (typeof e.link === "string") link = e.link;
  else if (typeof e.link === "object" && e.link !== null) {
    const l = e.link as Record<string, unknown>;
    link = (l["@_href"] as string) ?? "";
  }
  const title = typeof e.title === "string" ? stripHtml(e.title) : "";
  if (!link && !title) return null;
  if (!link) link = feedTitle;
  const date = firstString(e.pubDate, e.published, e.updated);
  const rawHtml = firstString(
    (e as Record<string, unknown>)["content:encoded"],
    e.content,
    e.description,
    e.summary,
  );
  const author = typeof e.author === "string"
    ? e.author
    : typeof e.author === "object" && e.author !== null
      ? String((e.author as Record<string, unknown>).name ?? "")
      : "";
  return {
    url: link,
    title,
    author: author || undefined,
    published_at: date ? normalizeDate(date) : null,
    raw_text: stripHtml(rawHtml).slice(0, 40000),
    metadata: { feed: feedTitle },
  };
}

function normalizeDate(d: string): string {
  const t = Date.parse(d);
  if (Number.isNaN(t)) return d;
  return new Date(t).toISOString().replace("T", " ").slice(0, 19);
}

export const rssAdapter: SourceAdapter = {
  name: "rss",
  sourceTypes: ["rss", "atom"],
  async fetch(base) {
    const errors: string[] = [];
    const items: CollectItem[] = [];
    try {
      const res = await fetchSafe(base);
      if (res.status !== 200) {
        errors.push(`RSS ${base}: HTTP ${res.status}`);
        return { items, errors };
      }
      const parsed = xml.parse(res.body) as Record<string, unknown>;
      const channelRss = parsed.rss as Record<string, unknown> | undefined;
      const channel = (channelRss?.channel as Record<string, unknown>) ?? (parsed["rdf:RDF"] as Record<string, unknown>);
      const feedTitle = typeof channel?.title === "string" ? channel.title : base;
      if (channel) {
        for (const e of asArray(channel.item as FeedEntry | FeedEntry[] | undefined)) {
          const item = entryToItem(e, feedTitle);
          if (item) items.push(item);
        }
      }
      const atom = parsed.feed as Record<string, unknown> | undefined;
      if (atom) {
        const ft = typeof atom.title === "string" ? atom.title : base;
        for (const e of asArray(atom.entry as FeedEntry | FeedEntry[] | undefined)) {
          const item = entryToItem(e, ft);
          if (item) items.push(item);
        }
      }
      if (items.length === 0) errors.push(`RSS ${base}: не найдено записей (возможно, формат не RSS/Atom)`);
    } catch (e) {
      errors.push(`RSS ${base}: ${String(e).slice(0, 300)}`);
    }
    return { items, errors };
  },
};

// ---------- Sitemap ----------

export const sitemapAdapter: SourceAdapter = {
  name: "sitemap",
  sourceTypes: ["sitemap"],
  async fetch(base) {
    const errors: string[] = [];
    const items: CollectItem[] = [];
    try {
      const res = await fetchSafe(base);
      if (res.status !== 200) {
        errors.push(`Sitemap ${base}: HTTP ${res.status}`);
        return { items, errors };
      }
      const parsed = xml.parse(res.body) as Record<string, unknown>;
      const urlset = parsed.urlset as Record<string, unknown> | undefined;
      const sitemapIndex = parsed.sitemapindex as Record<string, unknown> | undefined;
      const urls: { loc: string; lastmod?: unknown }[] = [];
      if (urlset?.url) {
        for (const u of asArray(urlset.url as Record<string, unknown> | Record<string, unknown>[])) {
          if (typeof u.loc === "string") urls.push({ loc: u.loc, lastmod: u.lastmod });
        }
      }
      if (sitemapIndex?.sitemap) {
        // Берём до 3 вложенных sitemap, не более 50 ссылок суммарно.
        const subs = asArray(sitemapIndex.sitemap as Record<string, unknown> | Record<string, unknown>[]).slice(0, 3);
        for (const s of subs) {
          if (typeof s.loc !== "string") continue;
          try {
            const subRes = await fetchSafe(s.loc);
            const sub = xml.parse(subRes.body) as Record<string, unknown>;
            const set = (sub.urlset as Record<string, unknown> | undefined)?.url;
            for (const u of asArray(set as Record<string, unknown> | Record<string, unknown>[]) ?? []) {
              if (typeof u.loc === "string") urls.push({ loc: u.loc, lastmod: u.lastmod });
            }
          } catch (e) {
            errors.push(`Sitemap ${s.loc}: ${String(e).slice(0, 200)}`);
          }
        }
      }
      for (const u of urls.slice(0, 50)) {
        items.push({
          url: u.loc,
          title: u.loc.split("/").filter(Boolean).pop() ?? u.loc,
          published_at: typeof u.lastmod === "string" ? normalizeDate(u.lastmod) : null,
          raw_text: "",
          metadata: { fromSitemap: true },
        });
      }
      // Для sitemap текст собирают позже при обработке записи (process_item догружает страницу).
    } catch (e) {
      errors.push(`Sitemap ${base}: ${String(e).slice(0, 300)}`);
    }
    return { items, errors };
  },
};

// ---------- GitHub Search API ----------

const GITHUB_KEYWORDS = ["中文 工具", "Chinese tools open source", "微信 排版", "效率 工具", "AI 工具 中文"];
const GITHUB_PER_KEYWORD = 5;

interface GhRepo {
  full_name?: string;
  html_url?: string;
  description?: string;
  stargazers_count?: number;
  forks_count?: number;
  pushed_at?: string;
  license?: { spdx_id?: string } | null;
  language?: string;
}

export const githubSearchAdapter: SourceAdapter = {
  name: "github_search",
  sourceTypes: ["github_search"],
  async fetch(_base, opts) {
    const errors: string[] = [];
    const items: CollectItem[] = [];
    const headers: Record<string, string> = { accept: "application/vnd.github+json" };
    if (opts?.githubToken) headers.authorization = `Bearer ${opts.githubToken}`;
    for (const kw of GITHUB_KEYWORDS) {
      try {
        const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(kw)}&sort=updated&per_page=${GITHUB_PER_KEYWORD}`;
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 15000);
        const res = await fetch(url, { headers, signal: ctrl.signal });
        clearTimeout(t);
        if (!res.ok) {
          errors.push(`GitHub поиск "${kw}": HTTP ${res.status}${res.status === 403 || res.status === 429 ? " (лимит запросов)" : ""}`);
          continue;
        }
        const data = (await res.json()) as { items?: GhRepo[] };
        for (const repo of data.items ?? []) {
          if (!repo.html_url || !repo.full_name) continue;
          const parts = [repo.description ?? "", `语言: ${repo.language ?? "未知"}`, `Stars: ${repo.stargazers_count ?? 0}`, `Forks: ${repo.forks_count ?? 0}`, `最近更新: ${repo.pushed_at ?? ""}`, `License: ${repo.license?.spdx_id ?? "无"}`].join("\n");
          items.push({
            url: repo.html_url,
            title: repo.full_name,
            published_at: repo.pushed_at ? normalizeDate(repo.pushed_at) : null,
            raw_text: parts,
            metadata: { stars: repo.stargazers_count, forks: repo.forks_count, license: repo.license?.spdx_id ?? "unknown", github: true },
          });
        }
      } catch (e) {
        errors.push(`GitHub поиск "${kw}": ${String(e).slice(0, 200)}`);
      }
    }
    return { items, errors };
  },
};

// ---------- Универсальная HTML-страница-список ----------
// Скачивает страницу и отдаёт её как одну запись; извлечение ссылок — будущий этап (см. LIMITATIONS).

export const htmlListAdapter: SourceAdapter = {
  name: "html_list",
  sourceTypes: ["html_list"],
  async fetch(base) {
    const errors: string[] = [];
    const items: CollectItem[] = [];
    try {
      const res = await fetchSafe(base);
      if (res.status !== 200) {
        errors.push(`HTML ${base}: HTTP ${res.status}`);
        return { items, errors };
      }
      items.push({
        url: base,
        title: base,
        raw_text: htmlToText(res.body).slice(0, 60000),
        metadata: { htmlPage: true },
      });
    } catch (e) {
      errors.push(`HTML ${base}: ${String(e).slice(0, 300)}`);
    }
    return { items, errors };
  },
};

// ---------- Ручной ввод (без сетевых запросов) ----------

export const manualAdapter: SourceAdapter = {
  name: "manual",
  sourceTypes: ["manual"],
  async fetch() {
    return { items: [], errors: [] }; // записи попадают через POST /admin/url
  },
};

// ---------- Hacker News (Algolia) — англоязычные сигналы спроса ----------
// Публичный API без ключей: https://hn.algolia.com/api/v1/search
// Ищем обсуждения китайских продуктов — это один из «источников спроса» (раздел 4 ТЗ).

interface HnHit {
  objectID?: string;
  title?: string | null;
  url?: string | null;
  story_text?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at?: string | null;
  author?: string | null;
}

/** Чистая функция: попадания Algolia → записи конвейера (тестируется без сети). */
export function algoliaHitsToItems(hits: HnHit[]): CollectItem[] {
  const items: CollectItem[] = [];
  for (const h of hits) {
    if (!h.objectID) continue;
    const discussion = `https://news.ycombinator.com/item?id=${h.objectID}`;
    const url = h.url || discussion;
    if (!h.title && !h.story_text) continue;
    const parts = [
      h.story_text ? htmlToText(h.story_text).slice(0, 4000) : "",
      `Точки: ${h.points ?? 0}`,
      `Комментарии: ${h.num_comments ?? 0}`,
      `Опубликовано: ${h.created_at ?? ""}`,
      `Автор: ${h.author ?? ""}`,
      `Обсуждение: ${discussion}`,
    ]
      .filter(Boolean)
      .join("\n");
    items.push({
      url,
      title: h.title ?? "",
      published_at: h.created_at ? normalizeDate(h.created_at) : null,
      raw_text: parts,
      metadata: { hn: true, points: h.points ?? 0, num_comments: h.num_comments ?? 0 },
    });
  }
  return items;
}

const HN_KEYWORDS = ["chinese app", "china saas", "chinese saas", "china ai tool", "made in china software"];

export const hnSearchAdapter: SourceAdapter = {
  name: "hn_search",
  sourceTypes: ["hn_search"],
  async fetch() {
    const errors: string[] = [];
    const items: CollectItem[] = [];
    for (const kw of HN_KEYWORDS) {
      try {
        const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(kw)}&tags=story&hitsPerPage=20`;
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 15000);
        const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
        clearTimeout(t);
        if (!res.ok) {
          errors.push(`HN поиск "${kw}": HTTP ${res.status}`);
          continue;
        }
        const data = (await res.json()) as { hits?: HnHit[] };
        items.push(...algoliaHitsToItems(data.hits ?? []));
      } catch (e) {
        errors.push(`HN поиск "${kw}": ${String(e).slice(0, 200)}`);
      }
    }
    return { items, errors };
  },
};

export const ADAPTERS: SourceAdapter[] = [rssAdapter, sitemapAdapter, githubSearchAdapter, htmlListAdapter, hnSearchAdapter, manualAdapter];

export function getAdapter(name: string): SourceAdapter | undefined {
  return ADAPTERS.find((a) => a.name === name);
}
