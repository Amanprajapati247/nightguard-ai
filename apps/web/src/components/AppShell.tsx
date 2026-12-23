"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bot,
  FileCode2,
  FileText,
  FolderGit2,
  GitBranch,
  LogOut,
  Moon,
  SearchCheck,
  Settings,
  ShieldAlert,
  Sparkles,
  Sun,
  Terminal,
  Wifi,
  WifiOff
} from "lucide-react";
import { useAuth } from "./AuthProvider";
import { useTheme } from "./ThemeProvider";
import { Button, Card, cn } from "./ui";

const NAV_ITEMS = [
  { href: "/", label: "Command Centre", icon: Activity },
  { href: "/agents", label: "Agent Control", icon: Bot },
  { href: "/repositories", label: "Repositories", icon: FolderGit2 },
  { href: "/issues", label: "Issue Intelligence", icon: SearchCheck },
  { href: "/fixes", label: "Code Fix Explorer", icon: FileCode2 },
  { href: "/workflow", label: "Live Workflow", icon: GitBranch },
  { href: "/night-shift", label: "Night Shift Monitor", icon: Terminal },
  { href: "/reports", label: "Morning Report", icon: FileText },
  { href: "/settings", label: "Settings", icon: Settings }
] as const;

export function AppShell({ children }: { readonly children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, loading, wsConnected, login, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [email, setEmail] = useState("admin@nightguard.local");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return (
      <div className="ng-backdrop ng-dot-grid flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="relative flex h-12 w-12 items-center justify-center">
            <span className="animate-ng-orbit absolute inset-0 rounded-full border-2 border-t-sky-400 border-r-transparent border-b-indigo-400 border-l-transparent" />
            <ShieldAlert className="h-5 w-5 text-sky-400" />
          </div>
          <span className="text-xs font-medium tracking-widest uppercase text-[var(--muted)]">
            Booting NightGuard
          </span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="ng-backdrop ng-dot-grid relative flex min-h-screen items-center justify-center overflow-hidden p-6">
        <div className="animate-ng-aurora pointer-events-none absolute -left-24 top-16 h-72 w-72 rounded-full bg-sky-500/20 blur-3xl" />
        <div className="animate-ng-aurora pointer-events-none absolute -right-24 bottom-12 h-80 w-80 rounded-full bg-indigo-500/20 blur-3xl" />

        <div className="relative z-10 w-full max-w-md space-y-5">
          <div className="animate-ng-in flex flex-col items-center text-center">
            <div className="relative mb-3 flex h-16 w-16 items-center justify-center">
              <span className="animate-ng-orbit absolute inset-0 rounded-full border border-dashed border-sky-400/50" />
              <span className="animate-ng-orbit-reverse absolute inset-1.5 rounded-full border border-indigo-400/40" />
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400/25 to-indigo-500/25 text-sky-400 shadow-[0_0_24px_rgba(56,189,248,0.35)]">
                <ShieldAlert className="h-5 w-5" />
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight">NightGuard AI</h1>
            <div className="mt-2 flex flex-wrap justify-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              <span className="ng-glass rounded-full px-2.5 py-0.5 text-sky-400">Omega</span>
              <span className="ng-glass rounded-full px-2.5 py-0.5 text-indigo-400">Tirion</span>
              <span className="ng-glass rounded-full px-2.5 py-0.5 text-emerald-400">SonarQube</span>
            </div>
          </div>

          <Card className="p-6" delayMs={80}>
            <form
              className="space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                setLoginError(null);
                setSubmitting(true);
                try {
                  await login(email, password);
                } catch (err) {
                  setLoginError(err instanceof Error ? err.message : "Authentication failed");
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)] outline-none transition-colors focus:border-sky-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)] outline-none transition-colors focus:border-sky-400"
                />
              </div>
              {loginError ? (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                  {loginError}
                </div>
              ) : null}
              <Button type="submit" disabled={submitting} className="w-full py-2.5">
                <Sparkles className="h-4 w-4" />
                {submitting ? "Signing in..." : "Sign In to Control Plane"}
              </Button>
            </form>
          </Card>
        </div>
      </div>
    );
  }

  const currentNav = NAV_ITEMS.find((item) => item.href === pathname);

  return (
    <div className="ng-backdrop ng-dot-grid flex min-h-screen text-[var(--text)]">
      <aside className="ng-glass hidden w-60 shrink-0 flex-col border-y-0 border-l-0 lg:flex">
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400/20 to-indigo-500/20 text-sky-400 shadow-[0_0_20px_rgba(56,189,248,0.28)]">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">NightGuard AI</div>
            <div className="text-[10px] font-medium uppercase tracking-widest text-[var(--muted)]">
              Night Ops v1.0
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-xs font-medium transition-all duration-200",
                  active
                    ? "border border-sky-400/30 bg-gradient-to-r from-sky-500/18 to-indigo-500/10 text-sky-400 shadow-[0_4px_18px_-6px_rgba(56,189,248,0.45)]"
                    : "border border-transparent text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                )}
              >
                {active ? <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-sky-400" /> : null}
                <Icon className={cn("h-4 w-4 shrink-0 transition-transform duration-200", !active && "group-hover:scale-110")} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border)] p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[var(--text)]">{user.name}</div>
              <div className="truncate text-[10px] text-[var(--muted)]">{user.email}</div>
            </div>
            <span className="shrink-0 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-sky-400">
              {user.role}
            </span>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="ng-glass sticky top-0 z-20 flex items-center justify-between gap-3 rounded-none border-x-0 border-t-0 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:hidden">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "whitespace-nowrap rounded-lg px-2.5 py-1 text-xs transition-colors",
                  pathname === item.href
                    ? "bg-sky-500/20 font-semibold text-sky-400"
                    : "text-[var(--muted)] hover:text-[var(--text)]"
                )}
              >
                {item.label}
              </Link>
            ))}
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            <span className="h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.9)]" />
            <span className="text-xs font-semibold tracking-tight text-[var(--text)]">
              {currentNav?.label ?? "NightGuard"}
            </span>
            <span className="rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[10px] text-[var(--muted)]">
              Omega • Tirion • Sonar
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold",
                wsConnected
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-500 dark:text-emerald-300"
                  : "border-amber-500/35 bg-amber-500/12 text-amber-500 dark:text-amber-300"
              )}
            >
              {wsConnected ? (
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <Wifi className="relative h-2 w-2" />
                </span>
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {wsConnected ? "Live Stream" : "Reconnecting"}
            </span>
            <Button variant="ghost" size="sm" onClick={toggleTheme} aria-label="Toggle color theme">
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <Button variant="ghost" size="sm" onClick={logout} aria-label="Sign out">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
