// Этап C — извлечение значимых фрагментов из HTML/текста (раздел 5.3 ТЗ).
// Не отправляем модели всю страницу без необходимости.

const PRICING_MARKERS = ["价格", "定价", "收费", "免费", "会员", "套餐", "订阅", "年费", "月费", "¥", "￥", "元/", "RMB", "CNY", "￥", "付费", "试用", "开源", "开源许可", "License"];
const REVIEW_MARKERS = ["用户评论", "评价", "评论", "反馈", "吐槽", "抱怨", "希望", "建议", "更新日志", "更新说明", "changelog"];
const METRIC_MARKERS = ["用户", "收入", "月入", "利润", "流水", "日活", "月活", "下载", "安装", "粉丝", "曝光", "万+", "k+", "订阅者", "付费用户"];

export interface Fragments {
  title: string;
  subtitle: string;
  description: string;
  pricing: string[];
  reviews: string[];
  metrics: string[];
  features: string[];
  license: string[];
  mainText: string; // сокращённый основной текст для анализа
}

/** Убрать script/style/nav/footer, вернуть видимый текст. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(nav|footer|header|aside)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

export function extractTitle(html: string): string {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
  if (og?.[1]) return decodeEntities(og[1]);
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t?.[1]) return decodeEntities(t[1]).trim();
  return "";
}

export function extractMetaDescription(html: string): string {
  const patterns = [
    /<meta[^>]+property=["']og:description["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+name=["']description["'][^>]*content=["']([^"']+)["']/i,
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m?.[1]) return decodeEntities(m[1]);
  }
  return "";
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
}

/**
 * Разбить текст на значимые фрагменты по маркерам.
 * Китайский текст не сегментируется пробелами, поэтому работаем построчно.
 */
export function extractFragments(rawText: string): Fragments {
  const lines = rawText.split(/\n+/).map((l) => l.trim()).filter((l) => l.length > 4);
  const pricing: string[] = [];
  const reviews: string[] = [];
  const metrics: string[] = [];
  const features: string[] = [];
  const license: string[] = [];

  for (const line of lines) {
    if (PRICING_MARKERS.some((m) => line.includes(m)) && line.length < 400) pricing.push(line);
    if (REVIEW_MARKERS.some((m) => line.includes(m)) && line.length < 500) reviews.push(line);
    if (METRIC_MARKERS.some((m) => line.includes(m)) && /\d/.test(line) && line.length < 300) metrics.push(line);
    if (/^(license|licence)[\s:：]/i.test(line) || line.includes("开源协议") || line.includes("开源许可证")) license.push(line);
    if (/^[•\-–*·]|^（?\d+[.、）)]|[功能|特性|亮点]/.test(line) && line.length < 300) features.push(line);
  }

  const mainText = lines.join("\n").slice(0, 12000);
  const description = lines.slice(0, 6).join(" ").slice(0, 1200);
  return {
    title: lines[0]?.slice(0, 200) ?? "",
    subtitle: lines[1]?.slice(0, 200) ?? "",
    description,
    pricing: dedupeStrings(pricing).slice(0, 15),
    reviews: dedupeStrings(reviews).slice(0, 15),
    metrics: dedupeStrings(metrics).slice(0, 12),
    features: dedupeStrings(features).slice(0, 20),
    license: dedupeStrings(license).slice(0, 5),
    mainText,
  };
}

function dedupeStrings(arr: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of arr) {
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

/** Выбрать фрагменты для отправки модели — сокращает стоимость и держит контекст в фокусе. */
export function selectFragmentsForLlm(f: Fragments): { label: string; text: string }[] {
  const out: { label: string; text: string }[] = [];
  if (f.description) out.push({ label: "описание", text: f.description });
  if (f.features.length > 0) out.push({ label: "функции", text: f.features.slice(0, 10).join("\n") });
  if (f.pricing.length > 0) out.push({ label: "цены", text: f.pricing.slice(0, 8).join("\n") });
  if (f.metrics.length > 0) out.push({ label: "заявленные метрики", text: f.metrics.slice(0, 6).join("\n") });
  if (f.reviews.length > 0) out.push({ label: "отзывы и пожелания", text: f.reviews.slice(0, 6).join("\n") });
  if (f.license.length > 0) out.push({ label: "лицензия", text: f.license.join("\n") });
  if (out.length <= 1 && f.mainText) out.push({ label: "основной текст", text: f.mainText.slice(0, 6000) });
  return out;
}
