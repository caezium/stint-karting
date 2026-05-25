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
    <header className="border-b border-rule px-6 py-4 flex items-center justify-between bg-cream/80 backdrop-blur supports-[backdrop-filter]:bg-cream/60 sticky top-0 z-30">
      <Link to="/" className="flex items-baseline gap-3 group">
        <span className="wordmark text-2xl text-ink">stint</span>
        <span className="text-[11px] text-mute hidden sm:inline">video review, locally</span>
      </Link>
      <div className="flex items-center gap-2">{right}</div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="border-t border-rule px-6 py-3 text-[11px] flex items-center justify-between text-mute">
      <span>Local-first · no SaaS</span>
      <span className="font-mono">localhost</span>
    </footer>
  );
}
