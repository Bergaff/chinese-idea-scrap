// Безопасная загрузка внешних URL (раздел 14/15 ТЗ):
// только http/https, запрет внутренних адресов, таймаут, лимит размера.

const MAX_BYTES = 2_000_000; // 2 МБ
const TIMEOUT_MS = 15_000;

const BLOCKED_HOSTS = new Set([
  "localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]", "metadata.google.internal",
  "169.254.169.254", "metadata", "internal",
]);

export function validateExternalUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: "Некорректный URL" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, error: `Разрешены только http/https (получено ${u.protocol})` };
  }
  const host = u.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host)) return { ok: false, error: `Внутренний адрес запрещён: ${host}` };
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
    return { ok: false, error: `Внутренний домен запрещён: ${host}` };
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const oct = ipv4.slice(1).map(Number) as [number, number, number, number];
    const [a, b] = oct;
    if (a === 0 || a === 10 || a === 127) return { ok: false, error: `Приватный IP запрещён: ${host}` };
    if (a === 169 && b === 254) return { ok: false, error: `Link-local IP запрещён: ${host}` };
    if (a === 172 && b >= 16 && b <= 31) return { ok: false, error: `Приватный IP запрещён: ${host}` };
    if (a === 192 && b === 168) return { ok: false, error: `Приватный IP запрещён: ${host}` };
  }
  if (host.startsWith("[") && (host.includes(":") && !host.startsWith("[2") && !host.startsWith("[3"))) {
    return { ok: false, error: `Не-публичный IPv6 запрещён: ${host}` };
  }
  return { ok: true, url: u };
}

export interface FetchResult {
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
  truncated: boolean;
}

/** Загрузка с таймаутом и лимитом размера. Произвольный код из страниц не исполняется — только чтение. */
export async function fetchSafe(rawUrl: string, extraHeaders?: Record<string, string>): Promise<FetchResult> {
  const check = validateExternalUrl(rawUrl);
  if (!check.ok) throw new Error(check.error);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(check.url.toString(), {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        // Браузерный UA: анти-боты (ProductHunt и др.) отдают 403 на «ботские» UA.
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8,ru;q=0.7",
        ...extraHeaders,
      },
    });
    const contentType = res.headers.get("content-type") ?? "";
    const reader = res.body?.getReader();
    if (!reader) return { status: res.status, finalUrl: res.url, contentType, body: "", truncated: false };
    const chunks: Uint8Array[] = [];
    let total = 0;
    let truncated = false;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        truncated = true;
        chunks.push(value.slice(0, value.byteLength - (total - MAX_BYTES)));
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
    }
    const body = new TextDecoder("utf-8").decode(concat(chunks));
    return { status: res.status, finalUrl: res.url, contentType, body, truncated };
  } finally {
    clearTimeout(timer);
  }
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
