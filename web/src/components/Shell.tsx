import { Link } from "react-router-dom";

/**
 * Shell variants:
 *  - <Shell>            — full-page wrapper for marketing-ish pages (home, 404).
 *                         Just sets the dark background; no nav row built in.
 *  - <TopNav>           — kept for back-compat (Project page uses it).
 *  - <Breadcrumb items> — flask-style top breadcrumb used on the clip page.
 *
 * The flask top bar is just `[wordmark] / [icon] workspace / [page] [v1]`
 * left-aligned, with action buttons on the right. No header bg/border.
 */

export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      {children}
    </div>
  );
}

export function TopNav({ right }: { right?: React.ReactNode } = {}) {
  return (
    <header className="flex items-center justify-between px-4 h-14 shrink-0">
      <Link to="/" className="flex items-baseline gap-2.5 group">
        <span className="wordmark text-[22px] text-foreground group-hover:opacity-90">stint</span>
      </Link>
      <div className="flex items-center gap-2">{right}</div>
    </header>
  );
}

// ----- Breadcrumb -----

export type BreadcrumbItem =
  | { kind: "wordmark"; label: string; to?: string }
  | { kind: "text"; label: string; to?: string; muted?: boolean }
  | { kind: "icon-text"; icon: "folder" | "home"; label: string; to?: string }
  | { kind: "lozenge"; label: string }
  | { kind: "slash" };

export function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center min-w-0 max-w-full sm:max-w-[65%]">
      {items.map((it, i) => {
        switch (it.kind) {
          case "wordmark":
            return (
              <BreadcrumbLink key={i} to={it.to}>
                <span className="wordmark text-[22px] text-foreground">{it.label}</span>
              </BreadcrumbLink>
            );
          case "slash":
            return <span key={i} className="bc-slash" aria-hidden>/</span>;
          case "icon-text":
            return (
              <BreadcrumbLink key={i} to={it.to}>
                <span className="flex items-center gap-1.5 text-[14px] text-muted-foreground hover:text-foreground transition truncate max-w-[180px]">
                  {it.icon === "folder" && (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>
                    </svg>
                  )}
                  <span dir="auto" className="truncate">{it.label}</span>
                </span>
              </BreadcrumbLink>
            );
          case "text":
            return (
              <BreadcrumbLink key={i} to={it.to}>
                <span dir="auto" className={`block text-[14px] truncate max-w-[260px] ${it.muted ? "text-muted-foreground" : "text-foreground"}`}>
                  {it.label}
                </span>
              </BreadcrumbLink>
            );
          case "lozenge":
            return <span key={i} className="lozenge ml-2">{it.label}</span>;
        }
      })}
    </nav>
  );
}

function BreadcrumbLink({ to, children }: { to?: string; children: React.ReactNode }) {
  return to ? (
    <Link to={to} className="min-w-0 hover:opacity-90 transition">
      {children}
    </Link>
  ) : (
    <span className="min-w-0">{children}</span>
  );
}
