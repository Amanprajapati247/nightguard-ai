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
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-sm text-[var(--muted)]">
        Initializing NightGuard AI Control Plane...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6">
        <Card className="w-full max-w-md p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">NightGuard AI</h1>
              <p className="text-xs text-[var(--muted)]">Autonomous Self-Healing Engineering Control Plane</p>
            </div>
          </div>

          <form
            className="mt-6 space-y-4"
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
              <label className="block text-xs font-medium text-[var(--muted)]">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-sky-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--muted)]">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter configured BOOTSTRAP_ADMIN_PASSWORD"
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-sky-500"
              />
            </div>
            {loginError ? (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                {loginError}
              </div>
            ) : null}
            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Signing in..." : "Sign In to Control Plane"}
            </Button>
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] lg:flex">
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">NightGuard AI</div>
            <div className="text-[11px] text-[var(--muted)]">Omega • Tirion • SonarQube</div>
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
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                  active
                    ? "bg-sky-500/15 font-semibold text-sky-400"
                    : "text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border)] p-4 text-xs">
          <div className="font-medium text-[var(--text)]">{user.name}</div>
          <div className="text-[var(--muted)]">
            {user.email} • <span className="uppercase">{user.role}</span>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-1 lg:hidden">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "whitespace-nowrap rounded-md px-2.5 py-1 text-xs",
                  pathname === item.href
                    ? "bg-sky-500/15 font-semibold text-sky-400"
                    : "text-[var(--muted)]"
                )}
              >
                {item.label}
              </Link>
            ))}
          </div>
          <div className="hidden text-xs text-[var(--muted)] lg:block">
            Autonomous Self-Healing Engineering Platform
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium",
                wsConnected
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-400"
              )}
            >
              {wsConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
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

        <main className="flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
