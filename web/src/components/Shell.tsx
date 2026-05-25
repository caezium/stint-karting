import { Link } from "react-router-dom";

export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-cream text-ink">
      <TopNav />
      <main className="flex-1 flex flex-col min-h-0">{children}</main>
      <Footer />
    </div>
  );
}

export function TopNav({ right }: { right?: React.ReactNode } = {}) {
  return (
    <header className="border-b-2 border-ink px-6 py-4 flex items-center justify-between bg-cream">
      <Link to="/" className="flex items-baseline gap-3 group">
        <span className="heading text-2xl tracking-tight">STINT</span>
        <span className="text-[10px] font-mono uppercase tracking-widest text-mute">v0.1 / brutalist video review</span>
      </Link>
      <div className="flex items-center gap-3">{right}</div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="border-t-2 border-ink px-6 py-3 text-[11px] font-mono uppercase tracking-widest flex items-center justify-between text-mute">
      <span>Local-first · No SaaS</span>
      <span>localhost</span>
    </footer>
  );
}
