import { useEffect, useMemo, useRef, useState } from "react";
import { analyzeSpotifyLibrary, createPublicPlaylist } from "./spotify/api";
import { disconnectSpotify, finishSpotifyLogin, startSpotifyLogin } from "./spotify/auth";
import { rankCandidates, type RankedTrack } from "./playlist/ranking";

const clientId = import.meta.env.VITE_SPOTIFY_CLIENT_ID?.trim() ?? "";
const redirectUri = import.meta.env.VITE_SPOTIFY_REDIRECT_URI?.trim() || window.location.origin;
const spotifyConfigured = Boolean(clientId);

function App() {
  const [connected, setConnected] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");
  const [rankedTracks, setRankedTracks] = useState<RankedTrack[]>([]);
  const [trackCount, setTrackCount] = useState(30);
  const [playlistName, setPlaylistName] = useState("Smart Shuffle");
  const [playlistUrl, setPlaylistUrl] = useState("");
  const callbackHandled = useRef(false);

  const selectedTracks = useMemo(
    () => rankedTracks.slice(0, trackCount),
    [rankedTracks, trackCount]
  );

  useEffect(() => {
    const callback = new URLSearchParams(window.location.search);
    if ((!callback.has("code") && !callback.has("error")) || callbackHandled.current) {
      return;
    }

    callbackHandled.current = true;
    void finishSpotifyLogin(clientId, redirectUri, callback)
      .then(() => setConnected(true))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "Spotify-Anmeldung fehlgeschlagen.");
      })
      .finally(() => {
        window.history.replaceState({}, document.title, window.location.pathname);
      });
  }, []);

  async function connect(): Promise<void> {
    setError("");
    try {
      await startSpotifyLogin(clientId, redirectUri);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Spotify-Anmeldung fehlgeschlagen.");
    }
  }

  function disconnect(): void {
    disconnectSpotify();
    setConnected(false);
    setRankedTracks([]);
    setPlaylistUrl("");
    setError("");
  }

  async function analyze(): Promise<void> {
    setError("");
    setRankedTracks([]);
    setPlaylistUrl("");
    setIsAnalyzing(true);
    try {
      const result = await analyzeSpotifyLibrary(clientId);
      const ranked = rankCandidates(result);
      setRankedTracks(ranked);
      if (ranked.length === 0) {
        setError("Es wurden keine passenden Kandidaten gefunden. Speichere weitere Titel oder höre mehr Musik, damit Spotify Top-Künstler ermitteln kann.");
      }
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Die Spotify-Daten konnten nicht geladen werden.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function createPlaylist(): Promise<void> {
    setError("");
    setIsCreating(true);
    try {
      const url = await createPublicPlaylist(
        clientId,
        playlistName.trim(),
        "Eine Auswahl neuerer Entdeckungen, basierend auf Top-Künstlern, gespeicherten Titeln und Hörverlauf.",
        selectedTracks
      );
      setPlaylistUrl(url);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Die Spotify-Playlist konnte nicht erstellt werden.");
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href={import.meta.env.BASE_URL} aria-label="Smart Shuffle Startseite">
          <span className="brand-mark" aria-hidden="true">s</span>
          <span>smart shuffle</span>
        </a>
        <span className="topbar-note">dein nächster Lieblingssong wartet</span>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow"><span className="pulse-dot" /> MUSIK, DIE NOCH NEU FÜR DICH IST</p>
          <h1>Dein Sound.<br /><span>Neue Seiten.</span></h1>
          <p className="hero-description">
            Wir verbinden die neuesten Alben und Singles deiner Top-Künstler mit
            Titeln aus deiner Bibliothek und suchen nach Songs, die du vielleicht
            noch nicht auf dem Schirm hast.
          </p>
          <div className="hero-actions">
            {!connected ? (
              <button
                className="button button-primary"
                onClick={() => void connect()}
                disabled={!spotifyConfigured}
                title={spotifyConfigured ? undefined : "VITE_SPOTIFY_CLIENT_ID ist noch nicht konfiguriert."}
              >
                <span className="spotify-mark" aria-hidden="true">◉</span>
                {spotifyConfigured ? "Mit Spotify verbinden" : "Spotify noch nicht konfiguriert"}
              </button>
            ) : (
              <>
                <button
                  className="button button-primary"
                  onClick={() => void analyze()}
                  disabled={isAnalyzing}
                >
                  {isAnalyzing ? <span className="spinner" /> : <span aria-hidden="true">↗</span>}
                  {isAnalyzing ? "Deine Musik wird analysiert..." : "Meine Musik entdecken"}
                </button>
                <button className="button button-quiet" onClick={disconnect}>Trennen</button>
              </>
            )}
          </div>
          <p className="privacy-note">
            <span aria-hidden="true">⌑</span>
            {spotifyConfigured
              ? "Sicher per PKCE verbunden. Kein Spotify-Passwort für diese App."
              : "Spotify-Login wird nach Einrichtung der Client-ID verfügbar."}
          </p>
        </div>

        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="art-disc">
            <div className="disc-label"><span>FF</span><small>VOL. 01</small></div>
          </div>
          <div className="art-card card-top">
            <span className="art-card-icon">♫</span><span>dein taste</span><b>↗</b>
          </div>
          <div className="art-card card-bottom">
            <span className="art-card-icon">✳</span><span>neue funde</span><b>✦</b>
          </div>
          <span className="spark spark-one">✦</span>
          <span className="spark spark-two">✳</span>
          <span className="spark spark-three">·</span>
        </div>
      </section>

      {error && <p className="notice notice-error" role="alert">{error}</p>}

      <section className="process-strip" aria-label="So funktioniert es">
        <div className="process-step">
          <span className="step-number">01</span>
          <div><h2>Dein Geschmack</h2><p>Top-Künstler und gespeicherte Titel als Startpunkt.</p></div>
        </div>
        <span className="step-arrow" aria-hidden="true">→</span>
        <div className="process-step">
          <span className="step-number">02</span>
          <div><h2>Ein bisschen neu</h2><p>Zuletzt gehörte Titel raus, Top-Tracks niedriger gerankt.</p></div>
        </div>
        <span className="step-arrow" aria-hidden="true">→</span>
        <div className="process-step">
          <span className="step-number">03</span>
          <div><h2>Deine Playlist</h2><p>Vorschau ansehen und öffentlich auf Spotify speichern.</p></div>
        </div>
      </section>

      {connected && (
        <section className="results-section" aria-labelledby="results-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">DEINE ENTDECKUNGEN</p>
              <h2 id="results-title">Playlist zusammenstellen</h2>
            </div>
            {rankedTracks.length > 0 && (
              <span className="result-count">{rankedTracks.length} mögliche Titel</span>
            )}
          </div>

          {rankedTracks.length > 0 ? (
            <>
              <div className="playlist-controls">
                <label>
                  <span>Playlist-Name</span>
                  <input
                    maxLength={100}
                    value={playlistName}
                    onChange={(event) => setPlaylistName(event.target.value)}
                  />
                </label>
                <label className="count-control">
                  <span>Titel</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={trackCount}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      setTrackCount(Number.isFinite(parsed) ? Math.min(100, Math.max(1, parsed)) : 1);
                    }}
                  />
                </label>
                <button
                  className="button button-primary create-button"
                  onClick={() => void createPlaylist()}
                  disabled={isCreating || !playlistName.trim()}
                >
                  {isCreating ? <span className="spinner" /> : null}
                  {isCreating ? "Wird erstellt..." : `Öffentliche Playlist erstellen (${selectedTracks.length})`}
                </button>
              </div>

              <p className="playlist-visibility"><span aria-hidden="true">◉</span> Wird öffentlich erstellt und ist für andere Spotify-Nutzer sichtbar.</p>
              {playlistUrl && (
                <div className="notice notice-success" role="status">
                  Playlist erstellt. <a href={playlistUrl} target="_blank" rel="noreferrer">Auf Spotify öffnen ↗</a>
                </div>
              )}

              <div className="track-list">
                {selectedTracks.map((track, index) => (
                  <article className="track-row" key={track.id}>
                    <span className="track-number">{String(index + 1).padStart(2, "0")}</span>
                    <div className="track-art" aria-hidden="true">
                      {track.album?.images?.[0]?.url
                        ? <img src={track.album.images[0].url} alt="" />
                        : <span>♫</span>}
                    </div>
                    <div className="track-info">
                      <h3>{track.name}</h3>
                      <p>{track.artists.map((artist) => artist.name).join(", ")}</p>
                    </div>
                    <span className="track-reason">{track.reason}</span>
                    {track.external_urls?.spotify && (
                      <a
                        className="track-link"
                        href={track.external_urls.spotify}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`${track.name} auf Spotify oeffnen`}
                      >↗</a>
                    )}
                  </article>
                ))}
              </div>
            </>
          ) : (
            <div className="empty-state">
              <span aria-hidden="true">✳</span>
              <p>{isAnalyzing ? "Wir suchen in deiner Musikbibliothek..." : "Verbunden! Starte die Analyse, um deine Playlist-Vorschau zu laden."}</p>
            </div>
          )}
        </section>
      )}

      <footer className="footer-note">
        <p>Ein Hinweis zur Neuheit: Spotify stellt keine vollständigen Hörzähler oder lebenslange Hörverläufe bereit. Die Auswahl ist eine Schätzung, keine Garantie für ungehörte Titel.</p>
        <span>SMART SHUFFLE <span aria-hidden="true">✳</span></span>
      </footer>
    </main>
  );
}

export default App;
