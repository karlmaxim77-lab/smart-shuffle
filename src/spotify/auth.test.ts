import { afterEach, describe, expect, it, vi } from "vitest";

describe("Spotify token refresh", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("shares an in-flight refresh and keeps tokens in memory", async () => {
    vi.resetModules();
    const sessionValues = new Map([
      ["spotify.pkce.state", "state-value"],
      ["spotify.pkce.verifier", "verifier-value"]
    ]);
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => sessionValues.get(key) ?? null,
      removeItem: (key: string) => sessionValues.delete(key),
      setItem: (key: string, value: string) => sessionValues.set(key, value)
    });
    const fetchMock = vi.fn(async (_input: URL | RequestInfo, init?: RequestInit) => {
      const body = String(init?.body);
      const isRefresh = body.includes("grant_type=refresh_token");
      return new Response(JSON.stringify(isRefresh
        ? { access_token: "refreshed-token", token_type: "Bearer", expires_in: 3600 }
        : { access_token: "initial-token", refresh_token: "refresh-token", token_type: "Bearer", expires_in: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const auth = await import("./auth");
    await auth.finishSpotifyLogin("client-id", "http://localhost/callback", new URLSearchParams({
      code: "auth-code",
      state: "state-value"
    }));
    const tokens = await Promise.all([
      auth.getSpotifyAccessToken("client-id"),
      auth.getSpotifyAccessToken("client-id")
    ]);

    expect(tokens).toEqual(["refreshed-token", "refreshed-token"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sessionValues.size).toBe(0);
  });
});
