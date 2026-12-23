// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Button, EmptyState, MetricTile, PageTitle, RadialRing, SignalBars, StatusPill } from "./ui";

describe("NightGuard UI components", () => {
  it("renders status pills, metric tiles, radial rings, buttons, and empty states", () => {
    const onClick = vi.fn();
    render(
      <div>
        <PageTitle code="MOD // 01" title="Command Centre" />
        <SignalBars active />
        <StatusPill status="COMPLETED" />
        <StatusPill status="AWAITING_APPROVAL" />
        <MetricTile label="Health" value="98%" hint="All gates green" percent={98} />
        <RadialRing percent={85} label="85%" />
        <Button onClick={onClick}>Start Shift</Button>
        <EmptyState title="No issues" description="Repository is healthy" />
      </div>
    );

    expect(screen.getByText("MOD // 01")).toBeTruthy();
    expect(screen.getByText("Command Centre")).toBeTruthy();
    expect(screen.getByText("COMPLETED")).toBeTruthy();
    expect(screen.getByText("AWAITING_APPROVAL")).toBeTruthy();
    expect(screen.getByText("98%")).toBeTruthy();
    expect(screen.getByText("85%")).toBeTruthy();
    expect(screen.getByText("No issues")).toBeTruthy();

    fireEvent.click(screen.getByText("Start Shift"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
