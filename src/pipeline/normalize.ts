// Нормализация и дедупликация (раздел 5.2 ТЗ).
// Чистые функции — покрыты unit-тестами.

const TRACKING_PARAMS = new Set([
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
  "fbclid", "gclid", "yclid", "igshid", "mc_cid", "mc_eid", "ref", "ref_src",
  "spm", "share_token", "share_medium", "share_plat", "share_sign", "share_user_id",
  "from", "vd_source", "tt_from", "weiin_id", "cmpid", "ctm_",
]);

/** Канонический URL: lowercase host, без фрагмента, без tracking-параметров, сортировка параметров. */
export function canonicalizeUrl(input: string): string {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return input.trim();
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return input.trim();
  u.hash = "";
  u.hostname = u.hostname.toLowerCase();
  if (u.pathname === "/index.html" || u.pathname === "/index.htm" || u.pathname === "/index.php") {
    u.pathname = "/";
  }
  const params = new URLSearchParams(u.search);
  const kept: [string, string][] = [];
  for (const [k, v] of params.entries()) {
    const kl = k.toLowerCase();
    if (TRACKING_PARAMS.has(kl) || kl.startsWith("utm_")) continue;
    kept.push([k, v]);
  }
  kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  u.search = "";
  for (const [k, v] of kept) u.searchParams.append(k, v);
  return u.toString();
}

/** Домен в нижнем регистре без www. */
export function domainOf(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Нормализованный текст для хеша: схлопнутые пробелы, нижний регистр. */
export function normalizeText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .trim()
    .toLowerCase();
}

/** SHA-256 hex (Web Crypto — работает и в Workers, и в Node 18+). */
export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Хеш содержимого для дедупликации. */
export async function contentHash(rawText: string): Promise<string> {
  return sha256Hex(normalizeText(rawText).slice(0, 20000));
}

/**
 * Сходство текстов через Жаккара по символным биграммам.
 * Подходит для китайского (нет пробелов) и русского.
 */
export function bigramSimilarity(a: string, b: string): number {
  const grams = (s: string): Set<string> => {
    const t = normalizeText(s).replace(/[，。、！？：；（）"'—,.!:;()?<>]/g, "");
    const out = new Set<string>();
    for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
    if (t.length === 1) out.add(t);
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return inter / (ga.size + gb.size - inter);
}

export interface DedupDecision {
  isDuplicate: boolean;
  dedupGroupId: string;
  duplicateOfId: number | null;
  reason: string;
}

/**
 * Решение о дубликате по правилам раздела 5.2:
 *  - одинаковый canonical URL;
 *  - одинаковый content hash;
 *  - одинаковый домен и сходное название (порог).
 */
export function dedupDecision(
  candidate: { canonicalUrl: string; contentHash: string; title: string },
  existing: { id: number; canonicalUrl: string; contentHash: string | null; title: string; dedupGroupId: string | null }[],
  titleThreshold = 0.82
): DedupDecision {
  for (const ex of existing) {
    if (ex.canonicalUrl === candidate.canonicalUrl) {
      return { isDuplicate: true, dedupGroupId: ex.dedupGroupId ?? `g${ex.id}`, duplicateOfId: ex.id, reason: `совпадает canonical URL с записью #${ex.id}` };
    }
    if (ex.contentHash && ex.contentHash === candidate.contentHash) {
      return { isDuplicate: true, dedupGroupId: ex.dedupGroupId ?? `g${ex.id}`, duplicateOfId: ex.id, reason: `совпадает хеш содержимого с записью #${ex.id}` };
    }
  }
  for (const ex of existing) {
    if (!ex.title || !candidate.title) continue;
    if (domainOf(ex.canonicalUrl) === domainOf(candidate.canonicalUrl)) {
      const sim = bigramSimilarity(ex.title, candidate.title);
      if (sim >= titleThreshold) {
        return {
          isDuplicate: true,
          dedupGroupId: ex.dedupGroupId ?? `g${ex.id}`,
          duplicateOfId: ex.id,
          reason: `одинаковый домен и сходное название (сходство ${sim.toFixed(2)}) с записью #${ex.id}`,
        };
      }
    }
  }
  // Новая группа: id первой записи подставит вызывающий код, если записей ещё нет — используем hash.
  const groupId = existing.length > 0 ? `g${existing[0]!.id}` : `gh-${candidate.contentHash.slice(0, 16)}`;
  return { isDuplicate: false, dedupGroupId: groupId, duplicateOfId: null, reason: "" };
}

export function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}
