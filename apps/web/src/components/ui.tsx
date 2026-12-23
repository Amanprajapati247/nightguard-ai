"use client";

import React from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: Array<string | undefined | null | false>) {
  return twMerge(clsx(inputs));
}

export function Card({
  className,
  children
}: {
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-sm",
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
    <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
      <div>
        <h3 className="text-sm font-semibold tracking-tight text-[var(--text)]">{title}</h3>
        {subtitle ? <p className="mt-0.5 text-xs text-[var(--muted)]">{subtitle}</p> : null}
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
    primary: "bg-sky-500 text-slate-950 hover:bg-sky-400 font-semibold",
    secondary:
      "border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:opacity-90 font-medium",
    danger: "bg-rose-600 text-white hover:bg-rose-500 font-semibold",
    ghost: "text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]"
  };
  const sizes = {
    sm: "px-2.5 py-1.5 text-xs rounded-md",
    md: "px-3.5 py-2 text-sm rounded-lg"
  };
  return (
    <button
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer",
        variants[variant],
        sizes[size],
        className
      )}
    />
  );
}

export function StatusPill({ status }: { readonly status: string }) {
  const s = status.toUpperCase();
  let cls = "bg-slate-500/15 text-slate-400 border-slate-500/30";
  if (["COMPLETED", "SUCCEEDED", "OK", "PASSED", "APPROVED", "IDLE", "RESOLVED"].includes(s)) {
    cls = "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  } else if (["RUNNING", "VALIDATING", "QUEUED", "PENDING", "IN_PROGRESS"].includes(s)) {
    cls = "bg-sky-500/15 text-sky-400 border-sky-500/30";
  } else if (["AWAITING_APPROVAL", "RETRYING", "WARN", "DEGRADED", "MEDIUM", "RECOVERING"].includes(s)) {
    cls = "bg-amber-500/15 text-amber-400 border-amber-500/30";
  } else if (["FAILED", "ERROR", "CRITICAL", "HIGH", "REJECTED", "CANCELLED", "OFFLINE"].includes(s)) {
    cls = "bg-rose-500/15 text-rose-400 border-rose-500/30";
  }
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium", cls)}>
      {status}
    </span>
  );
}

export function MetricTile({
  label,
  value,
  hint,
  icon
}: {
  readonly label: string;
  readonly value: string | number;
  readonly hint?: string;
  readonly icon?: React.ReactNode;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-[var(--muted)]">{label}</span>
        {icon ? <span className="text-[var(--accent)]">{icon}</span> : null}
      </div>
      <div className="mt-2 truncate text-xl sm:text-2xl font-bold tracking-tight text-[var(--text)]" title={String(value)}>
        {value}
      </div>
      {hint ? <div className="mt-1 text-xs text-[var(--muted)]">{hint}</div> : null}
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
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] p-10 text-center">
      <div className="text-sm font-semibold text-[var(--text)]">{title}</div>
      <p className="mt-1 max-w-md text-xs text-[var(--muted)]">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
