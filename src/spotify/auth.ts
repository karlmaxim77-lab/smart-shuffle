const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const VERIFIER_KEY = "spotify.pkce.verifier";
const STATE_KEY = "spotify.pkce.state";
const SCOPES = [
  "user-top-read",
  "user-read-recently-played",
  "user-library-read",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-public"
].join(" ");

interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
}

interface ActiveToken {
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
}

let activeToken: ActiveToken | null = null;
let refreshInFlight: Promise<string> | null = null;
let tokenGeneration = 0;

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return base64Url(bytes);
}

async function createChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

export async function startSpotifyLogin(clientId: string, redirectUri: string): Promise<void> {
  if (!clientId) {
    throw new Error("Die Spotify Client-ID fehlt. Bitte VITE_SPOTIFY_CLIENT_ID in .env.local setzen.");
  }

  const verifier = randomToken(64);
  const state = randomToken();
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  sessionStorage.setItem(STATE_KEY, state);

  const authorizeUrl = new URL(AUTHORIZE_URL);
  authorizeUrl.search = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    code_challenge_method: "S256",
    code_challenge: await createChallenge(verifier)
  }).toString();

  window.location.assign(authorizeUrl);
}

async function requestToken(body: URLSearchParams): Promise<TokenResponse> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  const result: unknown = await response.json().catch(() => null);

  if (!response.ok || !isTokenResponse(result)) {
    const message = isRecord(result) && typeof result.error_description === "string"
      ? result.error_description
      : "Spotify konnte die Anmeldung nicht abschliessen.";
    throw new Error(message);
  }

  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTokenResponse(value: unknown): value is TokenResponse {
  return isRecord(value)
    && typeof value.access_token === "string"
    && typeof value.token_type === "string"
    && typeof value.expires_in === "number";
}

function clearLoginTransaction(): void {
  sessionStorage.removeItem(VERIFIER_KEY);
  sessionStorage.removeItem(STATE_KEY);
}

export async function finishSpotifyLogin(
  clientId: string,
  redirectUri: string,
  callback: URLSearchParams
): Promise<void> {
  const providerError = callback.get("error");
  const code = callback.get("code");
  const state = callback.get("state");
  const expectedState = sessionStorage.getItem(STATE_KEY);
  const verifier = sessionStorage.getItem(VERIFIER_KEY);

  try {
    if (providerError) {
      throw new Error(providerError === "access_denied"
        ? "Spotify-Zugriff wurde abgelehnt."
          : `Spotify-Anmeldung fehlgeschlagen: ${providerError}`);
    }
    if (!code || !state || !expectedState || state !== expectedState || !verifier) {
      throw new Error("Die Anmeldung ist ungueltig oder abgelaufen. Bitte erneut verbinden.");
    }

    const token = await requestToken(new URLSearchParams({
      client_id: clientId,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier
    }));
    activeToken = {
      accessToken: token.access_token,
      expiresAt: Date.now() + token.expires_in * 1000,
      refreshToken: token.refresh_token
    };
    tokenGeneration += 1;
    refreshInFlight = null;
  } finally {
    clearLoginTransaction();
  }
}

export async function getSpotifyAccessToken(clientId: string): Promise<string> {
  if (!activeToken) {
    throw new Error("Bitte verbinde zuerst dein Spotify-Konto.");
  }
  if (activeToken.expiresAt > Date.now() + 30_000) {
    return activeToken.accessToken;
  }
  if (!activeToken.refreshToken) {
    activeToken = null;
    throw new Error("Deine Spotify-Sitzung ist abgelaufen. Bitte erneut verbinden.");
  }
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const previousRefreshToken = activeToken.refreshToken;
  const generation = tokenGeneration;
  const refresh = requestToken(new URLSearchParams({
    client_id: clientId,
    grant_type: "refresh_token",
    refresh_token: previousRefreshToken
  })).then((token) => {
    if (!activeToken || tokenGeneration !== generation || activeToken.refreshToken !== previousRefreshToken) {
      throw new Error("Deine Spotify-Sitzung wurde während der Aktualisierung getrennt.");
    }
    activeToken = {
      accessToken: token.access_token,
      expiresAt: Date.now() + token.expires_in * 1000,
      refreshToken: token.refresh_token ?? previousRefreshToken
    };
    tokenGeneration += 1;
    return activeToken.accessToken;
  }).finally(() => {
    if (refreshInFlight === refresh) {
      refreshInFlight = null;
    }
  });
  refreshInFlight = refresh;
  return refresh;
}

export function disconnectSpotify(): void {
  activeToken = null;
  tokenGeneration += 1;
  refreshInFlight = null;
  clearLoginTransaction();
}
