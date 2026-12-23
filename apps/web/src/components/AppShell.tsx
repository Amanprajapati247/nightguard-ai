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
  PanelLeftClose,
  PanelLeftOpen,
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
import { Button, Card, cn, SignalBars } from "./ui";

const NAV_ITEMS = [
  { code: "01", href: "/", label: "Command Centre", short: "Command", icon: Activity },
  { code: "02", href: "/agents", label: "Agent Control", short: "Agents", icon: Bot },
  { code: "03", href: "/repositories", label: "Repositories", short: "Repos", icon: FolderGit2 },
  { code: "04", href: "/issues", label: "Issue Intelligence", short: "Issues", icon: SearchCheck },
  { code: "05", href: "/fixes", label: "Code Fix Explorer", short: "Fixes", icon: FileCode2 },
  { code: "06", href: "/workflow", label: "Live Workflow", short: "DAG", icon: GitBranch },
  { code: "07", href: "/night-shift", label: "Night Shift Monitor", short: "Shift", icon: Terminal },
  { code: "08", href: "/reports", label: "Morning Report", short: "Report", icon: FileText },
  { code: "09", href: "/settings", label: "Settings", short: "Config", icon: Settings }
] as const;

export function AppShell({ children }: { readonly children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, loading, wsConnected, login, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [compactDock, setCompactDock] = useState(false);
  const [email, setEmail] = useState("admin@nightguard.local");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return (
      <div className="ng-backdrop ng-dot-grid flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="relative flex h-14 w-14 items-center justify-center">
            <span className="animate-ng-orbit absolute inset-0 rounded-full border-2 border-t-cyan-400 border-r-transparent border-b-indigo-400 border-l-transparent" />
            <ShieldAlert className="h-6 w-6 text-cyan-400" />
          </div>
          <span className="font-mono text-[11px] font-bold tracking-[0.25em] uppercase text-cyan-400">
            INITIALIZING NIGHTGUARD OS
          </span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="ng-backdrop ng-dot-grid relative flex min-h-screen items-center justify-center overflow-hidden p-6">
        <div className="animate-ng-aurora pointer-events-none absolute -left-24 top-12 h-80 w-80 rounded-full bg-cyan-500/20 blur-3xl" />
        <div className="animate-ng-aurora pointer-events-none absolute -right-24 bottom-8 h-96 w-96 rounded-full bg-indigo-500/20 blur-3xl" />

        <div className="relative z-10 w-full max-w-md space-y-6">
          <div className="animate-ng-in flex flex-col items-center text-center">
            <div className="relative mb-4 flex h-20 w-20 items-center justify-center">
              <span className="animate-ng-orbit absolute inset-0 rounded-full border border-dashed border-cyan-400/55" />
              <span className="animate-ng-orbit-reverse absolute inset-2 rounded-full border border-indigo-400/45" />
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400/25 to-indigo-500/25 text-cyan-400 shadow-[0_0_28px_rgba(34,211,238,0.45)]">
                <ShieldAlert className="h-5 w-5" />
              </div>
            </div>
            <h1 className="ng-title text-3xl font-extrabold tracking-tight">NightGuard AI</h1>
            <div className="mt-2.5 flex flex-wrap justify-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-widest">
              <span className="ng-glass rounded-full border-cyan-400/35 px-3 py-0.5 text-cyan-400">OMEGA</span>
              <span className="ng-glass rounded-full border-indigo-400/35 px-3 py-0.5 text-indigo-400">TIRION</span>
              <span className="ng-glass rounded-full border-emerald-400/35 px-3 py-0.5 text-emerald-400">SONARQUBE</span>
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
                <label
                  htmlFor="nightguard-login-email"
                  className="block font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--muted)]"
                >
                  Operator Email
                </label>
                <input
                  id="nightguard-login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)] outline-none transition-all focus:border-cyan-400 focus:shadow-[0_0_18px_-6px_rgba(34,211,238,0.5)]"
                />
              </div>
              <div>
                <label
                  htmlFor="nightguard-login-password"
                  className="block font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--muted)]"
                >
                  Access Key
                </label>
                <input
                  id="nightguard-login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)] outline-none transition-all focus:border-cyan-400 focus:shadow-[0_0_18px_-6px_rgba(34,211,238,0.5)]"
                />
              </div>
              {loginError ? (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                  {loginError}
                </div>
              ) : null}
              <Button type="submit" disabled={submitting} className="w-full py-2.5">
                <Sparkles className="h-4 w-4" />
                {submitting ? "Authenticating..." : "Sign In to Control Plane"}
              </Button>
            </form>
          </Card>
        </div>
      </div>
    );
  }

  const currentNav = NAV_ITEMS.find((item) => item.href === pathname) ?? NAV_ITEMS[0];

  return (
    <div className="ng-backdrop ng-dot-grid flex min-h-screen text-[var(--text)]">
      {/* Floating Futuristic Left Command Dock */}
      <aside
        className={cn(
          "ng-glass ng-hud sticky top-3 my-3 ml-3 hidden h-[calc(100vh-1.5rem)] shrink-0 flex-col rounded-2xl transition-all duration-300 lg:flex",
          compactDock ? "w-[76px]" : "w-[244px]"
        )}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-3.5">
          <Link href="/" className="flex min-w-0 items-center gap-2.5">
            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400/25 via-sky-500/20 to-indigo-500/25 text-cyan-400 shadow-[0_0_22px_rgba(34,211,238,0.4)]">
              <span className="animate-ng-orbit absolute inset-0 rounded-xl border border-dashed border-cyan-400/40" />
              <ShieldAlert className="relative h-4 w-4" />
            </div>
            {!compactDock ? (
              <div className="min-w-0">
                <div className="ng-title truncate text-sm font-extrabold tracking-tight">NIGHTGUARD</div>
                <div className="font-mono text-[9px] font-semibold tracking-[0.22em] text-cyan-400/80">
                  AUTONOMOUS OS
                </div>
              </div>
            ) : null}
          </Link>
          {!compactDock ? (
            <button
              type="button"
              onClick={() => setCompactDock(true)}
              aria-label="Collapse navigation dock"
              className="rounded-lg p-1.5 text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-cyan-400 cursor-pointer"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <nav className="flex-1 space-y-1.5 overflow-y-auto p-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {compactDock ? (
            <button
              type="button"
              onClick={() => setCompactDock(false)}
              aria-label="Expand navigation dock"
              className="mb-2 flex w-full items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2 text-[var(--muted)] transition-colors hover:border-cyan-400/45 hover:text-cyan-400 cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          ) : null}

          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.label}
                className={cn(
                  "group relative flex items-center gap-3 rounded-xl px-2.5 py-2 text-xs font-medium transition-all duration-200",
                  compactDock && "justify-center px-2",
                  active
                    ? "border border-cyan-400/45 bg-gradient-to-r from-cyan-500/20 via-sky-500/12 to-indigo-500/10 text-[var(--text)] shadow-[0_0_24px_-6px_rgba(34,211,238,0.55)]"
                    : "border border-transparent text-[var(--muted)] hover:border-[var(--border)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                )}
              >
                {active ? (
                  <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-cyan-400 shadow-[0_0_10px_#22d3ee]" />
                ) : null}
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-all duration-200",
                    active
                      ? "border-cyan-400/45 bg-cyan-400/15 text-cyan-400"
                      : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)] group-hover:border-cyan-400/35 group-hover:text-cyan-400"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                {!compactDock ? (
                  <>
                    <span className={cn("min-w-0 flex-1 truncate", active && "font-semibold")}>{item.label}</span>
                    <span
                      className={cn(
                        "font-mono text-[9px] font-bold tracking-wider",
                        active ? "text-cyan-400" : "text-[var(--muted)]/60 group-hover:text-cyan-400/80"
                      )}
                    >
                      {item.code}
                    </span>
                  </>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border)] p-3">
          {compactDock ? (
            <div className="flex flex-col items-center gap-2">
              <SignalBars active={wsConnected} />
              <span className="rounded-full border border-cyan-400/35 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9px] font-bold text-cyan-400">
                {user.role.slice(0, 3).toUpperCase()}
              </span>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">
                <div className="flex items-center gap-2">
                  <SignalBars active={wsConnected} />
                  <span className="font-mono text-[10px] font-semibold tracking-wider text-cyan-400">
                    OMEGA CORE
                  </span>
                </div>
                <span className="font-mono text-[9px] text-emerald-400">READY</span>
              </div>
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[var(--text)]">{user.name}</div>
                  <div className="truncate font-mono text-[10px] text-[var(--muted)]">{user.email}</div>
                </div>
                <span className="shrink-0 rounded-full border border-cyan-400/35 bg-cyan-500/12 px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-cyan-400">
                  {user.role}
                </span>
              </div>
            </div>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Stylish Floating HUD Header Menu Bar */}
        <header className="sticky top-3 z-30 mx-3 mt-3 sm:mx-6">
          <div className="ng-glass ng-hud flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
            {/* Compact Mobile/Tablet Pill Menu */}
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:hidden">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-all",
                      active
                        ? "border-cyan-400/45 bg-cyan-500/18 font-semibold text-cyan-400 shadow-[0_0_16px_-4px_rgba(34,211,238,0.5)]"
                        : "border-transparent text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.short}</span>
                  </Link>
                );
              })}
            </div>

            {/* Desktop HUD Route Telemetry & Quick Stack Chips */}
            <div className="hidden min-w-0 items-center gap-3 lg:flex">
              <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1">
                <span className="font-mono text-[10px] font-bold text-cyan-400">SYS // {currentNav.code}</span>
                <span className="text-xs font-semibold text-[var(--text)]">{currentNav.label}</span>
              </div>
              <div className="hidden items-center gap-1.5 font-mono text-[10px] xl:flex">
                <span className="rounded-lg border border-cyan-400/25 bg-cyan-500/8 px-2 py-0.5 text-cyan-400">
                  OMEGA
                </span>
                <span className="rounded-lg border border-indigo-400/25 bg-indigo-500/8 px-2 py-0.5 text-indigo-400">
                  TIRION
                </span>
                <span className="rounded-lg border border-emerald-400/25 bg-emerald-500/8 px-2 py-0.5 text-emerald-400">
                  SONAR
                </span>
              </div>
            </div>

            {/* Right Telemetry & Controls */}
            <div className="flex shrink-0 items-center gap-2">
              <div className="hidden items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 sm:flex">
                <SignalBars active={wsConnected} />
                <span className="font-mono text-[10px] font-semibold tracking-wider text-[var(--muted)]">
                  {wsConnected ? "SYNC" : "WAIT"}
                </span>
              </div>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-[11px] font-bold tracking-wide",
                  wsConnected
                    ? "border-emerald-400/40 bg-emerald-500/12 text-emerald-500 dark:text-emerald-300 shadow-[0_0_16px_-4px_rgba(52,211,153,0.45)]"
                    : "border-amber-400/40 bg-amber-500/12 text-amber-500 dark:text-amber-300"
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
              <Button variant="secondary" size="sm" onClick={toggleTheme} aria-label="Toggle color theme" className="px-2.5">
                {theme === "dark" ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4 text-indigo-500" />}
              </Button>
              <Button variant="secondary" size="sm" onClick={logout} aria-label="Sign out" className="px-2.5">
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
