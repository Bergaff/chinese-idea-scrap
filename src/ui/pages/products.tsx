// Список продуктов с фильтрами (9.2) и карточка продукта (9.3).

import { FC } from "hono/jsx";
import { Layout, ScoreBadges } from "../layout";

const CATEGORIES = ["", "инструмент", "расширение браузера", "SaaS", "мобильное приложение", "open source", "AI-инструмент", "платформа для авторов", "прочее"];
const SORTS = [
  { v: "overall", l: "по итоговому баллу" },
  { v: "demand", l: "по спросу" },
  { v: "adaptation", l: "по лёгкости адаптации" },
  { v: "fresh", l: "по свежести" },
  { v: "sources", l: "по числу источников" },
];

export interface ListProduct {
  id: number;
  name_original: string;
  name_ru: string;
  category: string;
  monetization_model: string;
  open_source: number;
  status: string;
  overall: number | null;
  demand: number | null;
  adaptation: number | null;
  sources: number;
  created_at: string;
}

export interface ProductsListProps {
  products: ListProduct[];
  filters: Record<string, string>;
  categories: string[];
  sources: { id: number; name: string }[];
  authWarning?: boolean;
}

export const ProductsListPage: FC<ProductsListProps> = ({ products, filters, categories, sources, authWarning }) => (
  <Layout title="Продукты" active="products" authWarning={authWarning}>
    <h1>Продукты <span class="muted">({products.length})</span></h1>
    <form method="get" action="/products" class="card filters">
      <label>Категория
        <select name="category">
          <option value="">— все —</option>
          {[...new Set([...categories, ...CATEGORIES])].filter(Boolean).sort().map((c) => (
            <option value={c} selected={filters.category === c}>{c}</option>
          ))}
        </select>
      </label>
      <label>Источник
        <select name="source">
          <option value="">— все —</option>
          {sources.map((s) => (
            <option value={String(s.id)} selected={filters.source === String(s.id)}>{s.name}</option>
          ))}
        </select>
      </label>
      <label>С даты <input type="date" name="from" value={filters.from ?? ""} /></label>
      <label>Итог ≥ <input type="number" name="min_overall" min="0" max="5" step="0.5" value={filters.min_overall ?? ""} /></label>
      <label>Спрос ≥ <input type="number" name="min_demand" min="0" max="5" step="0.5" value={filters.min_demand ?? ""} /></label>
      <label>Адаптация ≥ <input type="number" name="min_adaptation" min="0" max="5" step="0.5" value={filters.min_adaptation ?? ""} /></label>
      <label>
        <input type="checkbox" name="has_price" value="1" checked={filters.has_price === "1"} /> есть цена
      </label>
      <label>
        <input type="checkbox" name="open_source" value="1" checked={filters.open_source === "1"} /> open source
      </label>
      <label>
        <input type="checkbox" name="has_reviews" value="1" checked={filters.has_reviews === "1"} /> подтверждённые отзывы
      </label>
      <label>Сортировка
        <select name="sort">
          {SORTS.map((s) => (
            <option value={s.v} selected={filters.sort === s.v}>{s.l}</option>
          ))}
        </select>
      </label>
      <button class="btn primary" type="submit">Применить</button>
      <a class="btn" href="/products">Сбросить</a>
    </form>

    <div class="card table-wrap">
      <table>
        <tr>
          <th>Продукт</th><th>Категория</th><th>Монетизация</th><th>Оценки</th><th>Источники</th><th>Статус</th><th>Дата</th>
        </tr>
        {products.map((p) => (
          <tr>
            <td>
              <a href={`/products/${p.id}`}><span class="zh">{p.name_original}</span>{p.name_ru && ` — ${p.name_ru}`}</a>
              {p.open_source === 1 && <span class="badge os">open source</span>}
            </td>
            <td>{p.category || "—"}</td>
            <td>{p.monetization_model}</td>
            <td>
              <ScoreBadges scores={p.overall != null ? { overall: p.overall, demand: p.demand ?? 0 } : null} overall={p.overall ?? undefined} />
              {p.overall != null && <span class="muted"> спрос {p.demand} · адапт. {p.adaptation}</span>}
            </td>
            <td>{p.sources}</td>
            <td>{statusBadge(p.status)}</td>
            <td class="muted">{p.created_at?.slice(0, 10)}</td>
          </tr>
        ))}
        {products.length === 0 && (
          <tr><td colspan={7} class="muted">ничего не найдено — измените фильтры или запустите сбор</td></tr>
        )}
      </table>
    </div>
  </Layout>
);

export function statusBadge(status: string) {
  switch (status) {
    case "confirmed": return <span class="badge ok">подтверждена</span>;
    case "rejected": return <span class="badge bad">отклонена</span>;
    case "manual_review": return <span class="badge">ручная проверка</span>;
    default: return <span class="badge new">новая</span>;
  }
}

// ---------- Карточка продукта ----------

export interface CardData {
  product: Record<string, unknown>;
  scores: Record<string, unknown> | null;
  features: { feature_original: string; feature_ru: string; feature_type: string; confidence: number }[];
  translations: { id: number; original: string; literal_translation: string; normalized_meaning: string; translation_confidence: number; ambiguous_terms_json: string }[];
  evidence: { evidence_type: string; metric: string; value: string; unit: string; source_url: string; observed_at: string; reliability: number; notes: string }[];
  matches: { id: number; project: string; match_type: string; reason: string; recommended_feature: string; estimated_effort: string; match_score: number; confidence: string; review_status: string }[];
  sources: { url: string; title: string; first_seen_at: string }[];
  projects: { id: number; name: string }[];
}

export const ProductCardPage: FC<{ data: CardData; authWarning?: boolean }> = ({ data, authWarning }) => {
  const p = data.product as Record<string, string | number>;
  const jarr = (key: string): string[] => {
    try { return JSON.parse(String(p[key] ?? "[]")) as string[]; } catch { return []; }
  };
  const pricing = (() => { try { return JSON.parse(String(p.pricing_json ?? "[]")) as { plan: string; price: string; currency: string; period: string; notes: string }[]; } catch { return []; } })();
  const claimed = (() => { try { return JSON.parse(String(p.claimed_metrics_json ?? "[]")) as { text_original: string; text_ru: string }[]; } catch { return []; } })();
  const overall = data.scores ? Number(data.scores.overall_score) : null;
  const isConfirmed = p.status === "confirmed";

  return (
    <Layout title={`Карточка: ${String(p.name_ru || p.name_original)}`} active="products" authWarning={authWarning}>
      <div class="crumbs"><a href="/products">← Продукты</a></div>
      <h1>
        <span class="zh">{String(p.name_original)}</span>
        {p.name_ru ? ` — ${p.name_ru}` : ""}
      </h1>
      <p>
        <a href={String(p.canonical_url)} rel="noopener noreferrer" target="_blank">🔗 продукт</a>
        <span class="badge">{String(p.monetization_model)}</span>
        {p.open_source === 1 && <span class="badge os">open source · лицензия {String(p.license)}</span>}
        {statusBadge(String(p.status))}
        {p.favorite === 1 && <span class="badge fav">★ избранное</span>}
      </p>

      <div class="card">
        <h2>Оценки</h2>
        <ScoreBadges scores={data.scores ? {
          demand: Number(data.scores.demand_score),
          monetization: Number(data.scores.monetization_score),
          adaptation: Number(data.scores.adaptation_score),
          novelty: Number(data.scores.novelty_score),
          evidence: Number(data.scores.evidence_score),
        } : null} overall={overall ?? undefined} />
        {data.scores && (
          <ul class="muted small">
            {Object.entries(JSON.parse(String(data.scores.explanations_json ?? "{}")) as Record<string, string>).map(([k, v]) => (
              <li key={k}><b>{{ demand: "Спрос", monetization: "Монетизация", adaptation: "Адаптация", novelty: "Новизна", evidence: "Достоверность" }[k] ?? k}</b>: {v}</li>
            ))}
            <li>Версия формулы: {String(data.scores.score_version)} · рассчитано {String(data.scores.calculated_at)}</li>
          </ul>
        )}
        {!isConfirmed && <p class="banner warn">Карточка с недостатком данных — помечена как неподтверждённая. Заявления автора не считаются фактами.</p>}
        <div class="actions">
          <form method="post" action={`/products/${p.id}/action`} class="inline">
            <input type="hidden" name="action" value="confirm" /><button class="btn ok">✔ Подтвердить</button>
          </form>
          <form method="post" action={`/products/${p.id}/action`} class="inline">
            <input type="hidden" name="action" value="reject" /><button class="btn bad">✖ Отклонить</button>
          </form>
          <form method="post" action={`/products/${p.id}/action`} class="inline">
            <input type="hidden" name="action" value="favorite" /><button class="btn">★ В избранное</button>
          </form>
          <a class="btn" href={`/products/${p.id}/export.md`}>⤓ Markdown</a>
        </div>
      </div>

      <div class="grid-2">
        <section class="card">
          <h2>Описание</h2>
          <p><b>Проблема:</b> {String(p.problem) || <span class="muted">—</span>}</p>
          <p><b>Решение:</b> {String(p.solution) || <span class="muted">—</span>}</p>
          <p><b>Ключевая механика:</b> {String(p.core_mechanic) || <span class="muted">—</span>}</p>
          <p><b>Аудитория:</b> {jarr("target_users_json").join(", ") || <span class="muted">—</span>}</p>
          <p><b>Каналы дистрибуции:</b> {jarr("distribution_channels_json").join(", ") || <span class="muted">—</span>}</p>
          <p><b>Категория:</b> {String(p.category) || "—"}</p>
          <form method="post" action={`/products/${p.id}/edit`} class="inline-edit">
            <input type="text" name="category" placeholder="изменить категорию" defaultValue={String(p.category)} />
            <button class="btn small">Сохранить</button>
          </form>
        </section>

        <section class="card">
          <h2>Тарифы и монетизация</h2>
          {pricing.length ? (
            <table>
              <tr><th>Тариф</th><th>Цена</th><th>Период</th></tr>
              {pricing.map((x, i) => (
                <tr key={i}><td>{x.plan || "—"}</td><td>{x.price || "—"} {x.currency}</td><td>{x.period || "разово"}</td></tr>
              ))}
            </table>
          ) : (
            <p class="muted">тарифы не найдены</p>
          )}
          <h3>Заявленные метрики автора <span class="badge">не подтверждены</span></h3>
          <ul>
            {claimed.map((m, i) => (
              <li key={i}><span class="zh">{m.text_original}</span>{m.text_ru && ` — ${m.text_ru}`}</li>
            ))}
            {claimed.length === 0 && <li class="muted">—</li>}
          </ul>
        </section>
      </div>

      <section class="card">
        <h2>Функции</h2>
        <table>
          <tr><th>Оригинал</th><th>По-русски</th><th>Тип</th><th>Уверенность</th></tr>
          {data.features.map((f, i) => (
            <tr key={i}>
              <td class="zh">{f.feature_original || "—"}</td>
              <td>{f.feature_ru || <span class="muted">(перевод не выполнен — без LLM)</span>}</td>
              <td>{f.feature_type}</td>
              <td>{f.confidence}</td>
            </tr>
          ))}
          {data.features.length === 0 && <tr><td colspan={4} class="muted">—</td></tr>}
        </table>
      </section>

      <section class="card">
        <h2>Перевод и нормализованный смысл значимых фрагментов</h2>
        {data.translations.map((t, i) => (
          <details key={i} open={i === 0}>
            <summary class="zh">{t.original.slice(0, 120)}…</summary>
            <div class="translation">
              <p><b>Оригинал:</b> <span class="zh">{t.original}</span></p>
              <p><b>Дословный перевод:</b> {t.literal_translation}</p>
              <p><b>Нормализованный смысл:</b> {t.normalized_meaning}</p>
              <p class="muted">Уверенность перевода: {t.translation_confidence}; неоднозначные термины: {JSON.parse(t.ambiguous_terms_json || "[]").join(", ") || "—"}</p>
              <form method="post" action={`/translations/${t.id}/edit`} class="inline-edit">
                <input type="text" name="literal_translation" placeholder="исправить дословный перевод" defaultValue={t.literal_translation} />
                <input type="text" name="normalized_meaning" placeholder="исправить нормализованный смысл" defaultValue={t.normalized_meaning} />
                <button class="btn small">Сохранить</button>
              </form>
            </div>
          </details>
        ))}
        {data.translations.length === 0 && <p class="muted">переводы не сохранены (LLM отключён или фрагментов не было)</p>}
      </section>

      <section class="card">
        <h2>Признаки спроса</h2>
        <table>
          <tr><th>Показатель</th><th>Значение</th><th>Источник</th><th>Дата</th><th>Достоверность</th></tr>
          {data.evidence.map((e, i) => (
            <tr key={i} class={e.reliability < 0.4 ? "unreliable" : ""}>
              <td>{e.metric || e.evidence_type}</td>
              <td>{e.value} {e.unit}</td>
              <td>{e.source_url ? <a href={e.source_url} target="_blank" rel="noopener noreferrer">ссылка</a> : <span class="muted">—</span>}</td>
              <td class="muted">{e.observed_at.slice(0, 10)}</td>
              <td>{e.reliability.toFixed(2)}{e.reliability < 0.4 && <span class="badge">низкая</span>}</td>
            </tr>
          ))}
          {data.evidence.length === 0 && <tr><td colspan={5} class="muted">признаки спроса не собраны</td></tr>}
        </table>
        <p class="muted small">Каждый показатель имеет источник и дату наблюдения. Заявления автора помечены низкой достоверностью.</p>
      </section>

      <div class="grid-2">
        <section class="card">
          <h2>Жалобы пользователей</h2>
          <ul>{jarr("complaints_json").map((x) => <li>{x}</li>)}{jarr("complaints_json").length === 0 && <li class="muted">—</li>}</ul>
          <h2>Запрошенные функции</h2>
          <ul>{jarr("requested_features_json").map((x) => <li>{x}</li>)}{jarr("requested_features_json").length === 0 && <li class="muted">—</li>}</ul>
        </section>
        <section class="card">
          <h2>Возможные доработки и риски</h2>
          <p><b>Возможности адаптации:</b></p>
          <ul>{jarr("adaptation_opportunities_json").map((x) => <li>{x}</li>)}{jarr("adaptation_opportunities_json").length === 0 && <li class="muted">—</li>}</ul>
          <p><b>Юридические риски:</b></p>
          <ul class="risks">{jarr("legal_risks_json").map((x) => <li>{x}</li>)}{jarr("legal_risks_json").length === 0 && <li class="muted">не обнаружены автоматически — это не правовая проверка</li>}</ul>
          <p><b>Неопределённости:</b></p>
          <ul class="muted">{jarr("uncertainties_json").map((x) => <li>{x}</li>)}{jarr("uncertainties_json").length === 0 && <li>—</li>}</ul>
          <p class="muted small">Разделение «идея / механика / код / дизайн / контент / товарный знак»: использование механики допустимо, прямое копирование защищённых материалов — нет.</p>
        </section>
      </div>

      <section class="card">
        <h2>Сопоставление с вашими проектами</h2>
        {data.matches.map((m) => (
          <div class="match">
            <p>
              <b>{m.project}</b> · тип: {m.match_type} · совпадение {(m.match_score * 100).toFixed(0)}% · уверенность: {m.confidence}
              {m.review_status === "accepted" && <span class="badge ok">принято</span>}
              {m.review_status === "rejected" && <span class="badge bad">отклонено</span>}
            </p>
            <p><b>Рекомендация:</b> {m.recommended_feature || "—"} · <b>оценка сложности:</b> {m.estimated_effort || "—"}</p>
            <p class="muted">{m.reason}</p>
            {m.review_status === "pending" && (
              <div class="actions">
                <form method="post" action={`/matches/${m.id}/review`} class="inline">
                  <input type="hidden" name="decision" value="accepted" /><button class="btn ok small">✔ Принять</button>
                </form>
                <form method="post" action={`/matches/${m.id}/review`} class="inline">
                  <input type="hidden" name="decision" value="rejected" /><button class="btn bad small">✖ Отклонить</button>
                </form>
              </div>
            )}
          </div>
        ))}
        {data.matches.length === 0 && (
          <p class="muted">совпадений не найдено{data.projects.length === 0 ? " — добавьте проекты в разделе «Проекты»" : ""}</p>
        )}
      </section>

      <section class="card">
        <h2>Источники записи</h2>
        <ul>
          {data.sources.map((s, i) => (
            <li key={i}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.url}</a> <span class="muted">· обнаружено {s.first_seen_at.slice(0, 10)}</span></li>
          ))}
          {data.sources.length === 0 && <li class="muted">—</li>}
        </ul>
        <p class="muted small">Ссылка на первоисточник и дата наблюдения сохраняются обязательно (раздел 14 ТЗ).</p>
      </section>
    </Layout>
  );
};
