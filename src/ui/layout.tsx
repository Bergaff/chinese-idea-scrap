// Базовый layout панели (русский интерфейс).

import type { FC, PropsWithChildren } from "hono/jsx";

interface LayoutProps extends PropsWithChildren {
  title: string;
  active: string;
  authWarning?: boolean;
}

const NAV = [
  { href: "/", label: "Главная", key: "dashboard" },
  { href: "/products", label: "Продукты", key: "products" },
  { href: "/projects", label: "Проекты", key: "projects" },
  { href: "/sources", label: "Источники", key: "sources" },
  { href: "/insights", label: "Инфографика", key: "insights" },
  { href: "/reports", label: "Отчёты", key: "reports" },
  { href: "/jobs", label: "Задачи и журнал", key: "jobs" },
];

export const Layout: FC<LayoutProps> = ({ title, active, authWarning, children }) => (
  <html lang="ru">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title} — Разведка китайских микропроектов</title>
      <link rel="stylesheet" href="/static/style.css" />
      <link
        rel="icon"
        href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90'%3E🔍%3C/text%3E%3C/svg%3E"
      />
    </head>
    <body>
      <header class="topbar">
        <div class="topbar-inner">
          <a class="brand" href="/">🔍 Идея-разведка <span class="zh">中国</span></a>
          <nav>
            {NAV.map((n) => (
              <a href={n.href} class={active === n.key ? "active" : ""}>{n.label}</a>
            ))}
          </nav>
        </div>
      </header>
      {authWarning && (
        <div class="banner warn">
          ⚠️ ADMIN_PASSWORD не задан — панель открыта. Для защиты укажите ADMIN_PASSWORD в переменных окружения.
        </div>
      )}
      <main class="container">{children}</main>
      <footer class="footer">
        Система продуктовой разведки китайских микропроектов · MVP · Cloudflare Workers + D1 ·{" "}
        <a href="/export/products.json">JSON</a> · <a href="/export/products.csv">CSV</a> · <a href="/export/products.md">Markdown</a>
      </footer>
      <script src="/static/app.js" defer></script>
    </body>
  </html>
);

export const ScoreBadges: FC<{ scores: Record<string, number> | null; overall?: number }> = ({ scores, overall }) => {
  if (!scores) return <span class="muted">оценки не рассчитаны</span>;
  return (
    <div class="scores">
      <span class="pill overall" title="Итоговый балл">{overall ?? scores.overall ?? 0}</span>
      <span class="pill" title="Спрос">С {scores.demand ?? 0}</span>
      <span class="pill" title="Монетизация">M {scores.monetization ?? 0}</span>
      <span class="pill" title="Лёгкость адаптации">A {scores.adaptation ?? 0}</span>
      <span class="pill" title="Новизна механики">N {scores.novelty ?? 0}</span>
      <span class="pill" title="Достоверность">E {scores.evidence ?? 0}</span>
    </div>
  );
};

export function esc(s: string): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
