// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiFetch,
  getReportDownloadUrl,
  getStoredToken,
  getWebSocketUrl,
  setStoredToken
} from "./api";

describe("NightGuard Web API client helpers", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        }
      }
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setStoredToken(null);
  });

  it("stores tokens and builds clean WebSocket and report URLs", () => {
    expect(getStoredToken()).toBeNull();
    setStoredToken("tok_abc");
    expect(getStoredToken()).toBe("tok_abc");
    expect(getWebSocketUrl("tok abc")).toContain("/api/v1/events/ws?token=tok%20abc");
    expect(getReportDownloadUrl("rep_1", "md", "tok")).toContain("/api/v1/reports/rep_1/download?format=md&token=tok");
    setStoredToken(null);
    expect(getStoredToken()).toBeNull();
  });

  it("sends authenticated fetch requests and surfaces server error messages", async () => {
    setStoredToken("jwt_test");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ message: "Denied" }), { status: 403 }))
        .mockResolvedValueOnce(new Response("", { status: 502 }))
    );

    const ok = await apiFetch<{ ok: boolean }>("/api/v1/health", {
      method: "POST",
      body: JSON.stringify({ ping: 1 })
    });
    expect(ok.ok).toBe(true);

    const empty = await apiFetch<Record<string, unknown>>("/api/v1/empty");
    expect(empty).toEqual({});

    await expect(apiFetch("/api/v1/forbidden")).rejects.toThrow("Denied");
    await expect(apiFetch("/api/v1/bad-gateway")).rejects.toThrow("API request failed (502)");
  });
});
