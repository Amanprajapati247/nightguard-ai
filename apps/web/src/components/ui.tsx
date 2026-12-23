"use client";

import React from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: Array<string | undefined | null | false>) {
  return twMerge(clsx(inputs));
}

export function Card({
  className,
  children,
  delayMs
}: {
  readonly className?: string;
  readonly children: React.ReactNode;
  readonly delayMs?: number;
}) {
  return (
    <div
      style={delayMs ? { animationDelay: `${delayMs}ms` } : undefined}
      className={cn(
        "ng-glass animate-ng-in rounded-2xl transition-all duration-300 hover:border-[var(--border-strong)]",
        className
      )}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
      <div className="min-w-0">
        <h3 className="truncate text-sm font-semibold tracking-tight text-[var(--text)]">{title}</h3>
        {subtitle ? <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">{subtitle}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function CardBody({
  className,
  children
}: {
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  return <div className={cn("p-5", className)}>{children}</div>;
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly variant?: "primary" | "secondary" | "danger" | "ghost";
  readonly size?: "sm" | "md";
}) {
  const variants = {
    primary:
      "bg-gradient-to-r from-sky-400 to-indigo-400 text-slate-950 hover:from-sky-300 hover:to-indigo-300 shadow-[0_6px_20px_-6px_rgba(56,189,248,0.55)] font-semibold",
    secondary:
      "border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:border-[var(--border-strong)] font-medium",
    danger:
      "bg-rose-500/90 text-white hover:bg-rose-400 shadow-[0_6px_18px_-6px_rgba(244,63,94,0.5)] font-semibold",
    ghost: "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]"
  };
  const sizes = {
    sm: "px-3 py-1.5 text-xs rounded-lg",
    md: "px-4 py-2 text-sm rounded-xl"
  };
  return (
    <button
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-2 transition-all duration-200 active:scale-[0.97] disabled:opacity-45 disabled:pointer-events-none cursor-pointer",
        variants[variant],
        sizes[size],
        className
      )}
    />
  );
}

export function StatusPill({ status }: { readonly status: string }) {
  const s = status.toUpperCase();
  let cls = "bg-slate-500/12 text-slate-400 border-slate-500/25";
  let dotCls = "bg-slate-400";
  let live = false;

  if (["COMPLETED", "SUCCEEDED", "OK", "PASSED", "APPROVED", "IDLE", "RESOLVED", "SAVED"].includes(s)) {
    cls = "bg-emerald-500/12 text-emerald-500 dark:text-emerald-300 border-emerald-500/30";
    dotCls = "bg-emerald-400";
  } else if (["RUNNING", "VALIDATING", "QUEUED", "PENDING", "IN_PROGRESS", "ACTIVE"].includes(s)) {
    cls = "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/35";
    dotCls = "bg-sky-400";
    live = s === "RUNNING" || s === "VALIDATING" || s === "ACTIVE";
  } else if (["AWAITING_APPROVAL", "RETRYING", "WARN", "DEGRADED", "MEDIUM", "RECOVERING", "PAUSED"].includes(s)) {
    cls = "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35";
    dotCls = "bg-amber-400";
    live = s === "RECOVERING" || s === "RETRYING";
  } else if (["FAILED", "ERROR", "CRITICAL", "HIGH", "REJECTED", "CANCELLED", "OFFLINE"].includes(s)) {
    cls = "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35";
    dotCls = "bg-rose-400";
  }

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wide",
        cls
      )}
    >
      <span className="relative flex h-1.5 w-1.5">
        {live ? <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-75", dotCls)} /> : null}
        <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", dotCls)} />
      </span>
      {status}
    </span>
  );
}

export function RadialRing({
  percent,
  size = 44,
  stroke = 4,
  tone = "sky",
  label
}: {
  readonly percent: number;
  readonly size?: number;
  readonly stroke?: number;
  readonly tone?: "sky" | "emerald" | "amber" | "rose";
  readonly label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  const strokeColor =
    tone === "emerald"
      ? "#34d399"
      : tone === "amber"
        ? "#fbbf24"
        : tone === "rose"
          ? "#fb7185"
          : "#38bdf8";

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth={stroke} className="opacity-15" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          className="transition-all duration-700 ease-out"
        />
      </svg>
      {label !== undefined ? (
        <span className="absolute text-[10px] font-bold tabular-nums text-[var(--text)]">{label}</span>
      ) : null}
    </div>
  );
}

export function MetricTile({
  label,
  value,
  hint,
  icon,
  percent,
  tone = "sky"
}: {
  readonly label: string;
  readonly value: string | number;
  readonly hint?: string;
  readonly icon?: React.ReactNode;
  readonly percent?: number;
  readonly tone?: "sky" | "emerald" | "amber" | "rose";
}) {
  return (
    <Card className="group relative overflow-hidden p-4 hover:-translate-y-0.5">
      <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-sky-500/8 blur-xl transition-opacity duration-300 group-hover:opacity-100" />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-[var(--muted)]">
            {icon ? <span className="text-[var(--accent)]">{icon}</span> : null}
            <span className="truncate">{label}</span>
          </div>
          <div
            className="mt-2 truncate text-xl sm:text-2xl font-bold tracking-tight tabular-nums text-[var(--text)]"
            title={String(value)}
          >
            {value}
          </div>
          {hint ? <div className="mt-1 truncate text-[11px] text-[var(--muted)]">{hint}</div> : null}
        </div>
        {percent !== undefined ? (
          <RadialRing
            percent={percent}
            tone={tone}
            label={String(value).endsWith("%") ? undefined : `${Math.round(percent)}%`}
          />
        ) : null}
      </div>
    </Card>
  );
}

export function EmptyState({
  title,
  description,
  action
}: {
  readonly title: string;
  readonly description: string;
  readonly action?: React.ReactNode;
}) {
  return (
    <div className="ng-glass animate-ng-in relative flex flex-col items-center justify-center overflow-hidden rounded-2xl border-dashed p-10 text-center">
      <div className="relative mb-4 flex h-14 w-14 items-center justify-center">
        <span className="animate-ng-orbit absolute inset-0 rounded-full border border-dashed border-sky-400/45" />
        <span className="animate-ng-orbit-reverse absolute inset-1.5 rounded-full border border-indigo-400/35" />
        <span className="h-3 w-3 rounded-full bg-sky-400 shadow-[0_0_18px_rgba(56,189,248,0.85)]" />
      </div>
      <div className="text-sm font-semibold tracking-tight text-[var(--text)]">{title}</div>
      <p className="mt-1 max-w-sm text-xs text-[var(--muted)]">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
