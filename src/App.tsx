import { useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeSpotifyLibrary,
  createPublicPlaylist,
  loadArtistRecommendations,
  loadFavoriteHistory,
  loadPlaylistTracks,
  loadSavedTracks
} from "./spotify/api";
import { disconnectSpotify, finishSpotifyLogin, startSpotifyLogin } from "./spotify/auth";
import { getLocalRequestHint, getPromptSources, rankCandidates, selectPreviewTracks } from "./playlist/ranking";
import type { PlaylistAnalysis } from "./spotify/types";
import LegalDialog, { type LegalPage } from "./LegalDialog";

const promptTemplates = [
  { label: "Alle Playlists mischen", request: "Mix aus allen Playlists" },
  { label: "Vergessene Favoriten", request: "Vergessene Favoriten" },
  { label: "Nur Deutschrap", request: "Nur Deutschrap" },
  { label: "Energiegeladen fürs Gym", request: "Energiegeladen fürs Gym" }
];

const clientId = import.meta.env.VITE_SPOTIFY_CLIENT_ID?.trim() ?? "";
const redirectUri = import.meta.env.VITE_SPOTIFY_REDIRECT_URI?.trim() || window.location.origin;
const spotifyConfigured = Boolean(clientId);

function App() {
  const [connected, setConnected] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isLoadingSources, setIsLoadingSources] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");
  const [analysis, setAnalysis] = useState<PlaylistAnalysis | null>(null);
  const [includeSavedTracks, setIncludeSavedTracks] = useState(false);
  const [includeArtistTracks, setIncludeArtistTracks] = useState(false);
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<string[]>([]);
  const [request, setRequest] = useState("");
  const [noveltyPreference, setNoveltyPreference] = useState(50);
  const [trackCount, setTrackCount] = useState(30);
  const [removedTrackIds, setRemovedTrackIds] = useState<string[]>([]);
  const [playlistName, setPlaylistName] = useState("Smart Shuffle");
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [legalPage, setLegalPage] = useState<LegalPage | null>(null);
  const callbackHandled = useRef(false);
  const sourceLoadVersion = useRef(0);
  const pendingSourceLoads = useRef(new Set<string>());

  const rankedTracks = useMemo(() => analysis ? rankCandidates(analysis, {
    includeSavedTracks,
    includeArtistTracks,
    playlistIds: selectedPlaylistIds,
    request,
    noveltyPreference
  }) : [], [analysis, includeArtistTracks, includeSavedTracks, noveltyPreference, request, selectedPlaylistIds]);
  const previewTracks = useMemo(
    () => selectPreviewTracks(rankedTracks, trackCount, removedTrackIds),
    [rankedTracks, removedTrackIds, trackCount]
  );
  const requestHint = analysis ? getLocalRequestHint(request, analysis) : getLocalRequestHint(request);
  const promptSources = useMemo(
    () => analysis ? getPromptSources(request, analysis) : null,
    [analysis, request]
  );
  const effectiveSavedTracks = promptSources?.includeSavedTracks ?? includeSavedTracks;
  const effectiveArtistTracks = promptSources?.includeArtistTracks ?? includeArtistTracks;
  const effectivePlaylistIds = promptSources?.playlistIds ?? selectedPlaylistIds;
  const hasPromptWarning = requestHint.startsWith("Näherungsweise gefiltert")
    || requestHint.startsWith("Teilweise verstanden")
    || requestHint.startsWith("Nicht verstanden");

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

  useEffect(() => {
    setPlaylistUrl("");
  }, [includeArtistTracks, includeSavedTracks, noveltyPreference, playlistName, removedTrackIds, request, selectedPlaylistIds, trackCount]);

  useEffect(() => {
    setRemovedTrackIds([]);
  }, [analysis, includeArtistTracks, includeSavedTracks, noveltyPreference, request, selectedPlaylistIds]);

  useEffect(() => {
    if (!analysis) {
      return;
    }
    const tasks: Promise<void>[] = [];
    const accountId = analysis.accountId;
    const pending = pendingSourceLoads.current;
    const savedKey = `${accountId}:saved`;
    if (effectiveSavedTracks && !analysis.savedTracksLoaded && !pending.has(savedKey)) {
      pending.add(savedKey);
      tasks.push(loadSavedTracks(clientId, accountId).then((savedTracks) => {
        setAnalysis((current) => current?.accountId === accountId
          ? { ...current, savedTracks, savedTracksLoaded: true }
          : current);
      }).finally(() => pending.delete(savedKey)));
    }
    const needsFavoriteHistory = effectiveSavedTracks
      && /vergess|lange nicht|haven.t listened|not listened|long while/iu.test(request);
    const historyKey = `${accountId}:history`;
    if (needsFavoriteHistory && !analysis.recentlyPlayedLoaded && !pending.has(historyKey)) {
      pending.add(historyKey);
      tasks.push(loadFavoriteHistory(clientId, accountId).then((recentlyPlayed) => {
        setAnalysis((current) => current?.accountId === accountId
          ? { ...current, recentlyPlayed, recentlyPlayedLoaded: true }
          : current);
      }).finally(() => pending.delete(historyKey)));
    }
    const artistKey = `${accountId}:artists`;
    if (effectiveArtistTracks && !analysis.artistRecommendationsLoaded && !pending.has(artistKey)) {
      pending.add(artistKey);
      tasks.push(loadArtistRecommendations(clientId, accountId).then((recommendations) => {
        setAnalysis((current) => current?.accountId === accountId
          ? { ...current, ...recommendations, artistRecommendationsLoaded: true }
          : current);
      }).finally(() => pending.delete(artistKey)));
    }
    const selectedPlaylists = analysis.playlists.filter((playlist) =>
      effectivePlaylistIds.includes(playlist.id)
        && !playlist.tracksLoaded
        && playlist.snapshotId
        && !pending.has(`${accountId}:playlist:${playlist.id}`)
    );
    for (const playlist of selectedPlaylists) {
      const playlistKey = `${accountId}:playlist:${playlist.id}`;
      pending.add(playlistKey);
      tasks.push(loadPlaylistTracks(clientId, accountId, {
        id: playlist.id,
        snapshotId: playlist.snapshotId,
        tracksLoaded: false,
        tracks: playlist.tracks
      }).then((tracks) => {
        setAnalysis((current) => current?.accountId === accountId
          ? {
            ...current,
            playlists: current.playlists.map((item) => item.id === playlist.id
              ? { ...item, tracks, tracksLoaded: true }
              : item)
          }
          : current);
      }).finally(() => pending.delete(playlistKey)));
    }
    if (tasks.length === 0) {
      setIsLoadingSources([...pending].some((key) => key.startsWith(`${accountId}:`)));
      return;
    }
    const loadVersion = ++sourceLoadVersion.current;
    setIsLoadingSources(true);
    void Promise.allSettled(tasks).then((results) => {
      const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failure && sourceLoadVersion.current === loadVersion) {
        const reason: unknown = failure.reason;
        setError(reason instanceof Error ? reason.message : "Spotify-Quellen konnten nicht geladen werden.");
      }
      if (sourceLoadVersion.current === loadVersion) {
        setIsLoadingSources([...pending].some((key) => key.startsWith(`${accountId}:`)));
      }
    });
  }, [
    analysis,
    effectiveArtistTracks,
    effectivePlaylistIds,
    effectiveSavedTracks,
    request
  ]);

  async function connect(): Promise<void> {
    setError("");
    try {
      await startSpotifyLogin(clientId, redirectUri);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Spotify-Anmeldung fehlgeschlagen.");
    }
  }

  function disconnect(): void {
    sourceLoadVersion.current += 1;
    disconnectSpotify();
    setConnected(false);
    setAnalysis(null);
    setIncludeSavedTracks(false);
    setIncludeArtistTracks(false);
    setSelectedPlaylistIds([]);
    setRequest("");
    setNoveltyPreference(50);
    setRemovedTrackIds([]);
    setPlaylistUrl("");
    setError("");
    setIsLoadingSources(false);
  }

  async function analyze(): Promise<void> {
    sourceLoadVersion.current += 1;
    setError("");
    setIsLoadingSources(false);
    setAnalysis(null);
    setIncludeSavedTracks(false);
    setIncludeArtistTracks(false);
    setSelectedPlaylistIds([]);
    setPlaylistUrl("");
    setIsAnalyzing(true);
    try {
      const result = await analyzeSpotifyLibrary(clientId);
      setSelectedPlaylistIds([]);
      setAnalysis(result);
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
        "Eine individuelle Auswahl aus deinen Lieblingssongs, Playlists und Musikentdeckungen.",
        previewTracks
      );
      setPlaylistUrl(url);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Die Spotify-Playlist konnte nicht erstellt werden.");
    } finally {
      setIsCreating(false);
    }
  }

  function togglePlaylist(playlistId: string): void {
    setSelectedPlaylistIds((current) => current.includes(playlistId)
      ? current.filter((id) => id !== playlistId)
      : [...current, playlistId]);
  }

  function changeRequest(value: string): void {
    setRequest(value);
    if (!analysis) {
      return;
    }

    const promptSources = getPromptSources(value, analysis);
    if (promptSources) {
      setIncludeSavedTracks(promptSources.includeSavedTracks);
      setIncludeArtistTracks(promptSources.includeArtistTracks);
      setSelectedPlaylistIds(promptSources.playlistIds);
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
          <p className="eyebrow"><span className="pulse-dot" /> SPOTIFY PLAYLIST GENERATOR</p>
          <h1>Dein Sound.<br /><span>Neue Musik.</span></h1>
          <p className="hero-description">
            Entdecke passende Songs aus deinen Spotify-Lieblingssongs und Playlists.
            Wähle deine Quellen, prüfe die Vorschau und erstelle deinen eigenen Mix.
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
                  disabled={isAnalyzing || isLoadingSources}
                >
                  {isAnalyzing ? <span className="spinner" /> : <span aria-hidden="true">↗</span>}
                  {isAnalyzing
                    ? "Dein Spotify-Konto wird analysiert..."
                    : analysis ? "Konto neu analysieren" : "Mein Spotify-Konto analysieren"}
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
            <div className="disc-label"><span>SS</span><small>VOL. 01</small></div>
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
          <div><h2>Deine Spotify-Daten</h2><p>Lieblingssongs und Playlists plus begrenzte Hörsignale als Quellen.</p></div>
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
            {analysis && (
              <span className="result-count">{rankedTracks.length} passende Titel</span>
            )}
          </div>

          {analysis && (
            <div className="source-panel">
              <div className="source-panel-heading">
                <h3>Quellen auswählen</h3>
                <p>{analysis.savedTracks.length} Lieblingssongs geladen; {analysis.playlists.length} Playlists mit Metadaten. Playlist-Titel werden erst bei Auswahl geladen.</p>
              </div>
              <div className="source-options">
                <label className="source-option">
                  <input
                    type="checkbox"
                    checked={includeSavedTracks}
                    onChange={(event) => setIncludeSavedTracks(event.target.checked)}
                  />
                  <span>Lieblingssongs <small>{analysis.savedTracks.length} Titel</small></span>
                </label>
                <label className="source-option">
                  <input
                    type="checkbox"
                    checked={includeArtistTracks}
                    onChange={(event) => setIncludeArtistTracks(event.target.checked)}
                  />
                  <span>Neue Titel deiner Top-Künstler</span>
                </label>
              </div>
              <details className="playlist-picker">
                <summary>Playlists auswählen ({selectedPlaylistIds.length} von {analysis.playlists.length})</summary>
                {analysis.playlists.length > 0 ? (
                  <>
                    <div className="playlist-picker-actions">
                      <button type="button" className="text-button" onClick={() => setSelectedPlaylistIds(analysis.playlists.map((playlist) => playlist.id))}>Alle auswählen</button>
                      <button type="button" className="text-button" onClick={() => setSelectedPlaylistIds([])}>Keine auswählen</button>
                    </div>
                    <div className="playlist-picker-list">
                      {analysis.playlists.map((playlist) => (
                        <label className="source-option" key={playlist.id}>
                          <input
                            type="checkbox"
                            checked={selectedPlaylistIds.includes(playlist.id)}
                            onChange={() => togglePlaylist(playlist.id)}
                          />
                          <span>{playlist.name} <small>{playlist.trackCount ?? playlist.tracks.length} Titel</small></span>
                        </label>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="source-note">Spotify hat keine Playlists für dieses Konto zurückgegeben.</p>
                )}
              </details>
              <p className="active-sources" aria-live="polite">
                <strong>Aktive Quellen:</strong>{" "}
                {[
                  includeSavedTracks ? `Lieblingssongs (${analysis.savedTracks.length})` : "",
                  ...analysis.playlists
                    .filter((playlist) => selectedPlaylistIds.includes(playlist.id))
                    .map((playlist) => `${playlist.name} (${playlist.trackCount ?? playlist.tracks.length})`),
                  includeArtistTracks ? "neue Titel deiner Top-Künstler" : ""
                ].filter(Boolean).join(", ") || "keine ausgewählt"}
              </p>
              <label className="request-control">
                <span>Dein Playlist-Wunsch</span>
                <div className="prompt-presets" aria-label="Wunschvorlagen">
                  {promptTemplates.map((template) => (
                    <button
                      type="button"
                      className="prompt-preset"
                      key={template.request}
                      aria-pressed={request === template.request}
                      onClick={() => changeRequest(template.request)}
                    >
                      {template.label}
                    </button>
                  ))}
                </div>
                <textarea
                  maxLength={160}
                  value={request}
                  onChange={(event) => changeRequest(event.target.value)}
                  placeholder="z. B. deutsche Songs, English Pop, Russisch oder Deutscher Rap"
                />
              </label>
              <p className={`source-note ${hasPromptWarning ? "request-warning" : ""}`} role="status">
                {requestHint}
              </p>
              {isLoadingSources && <p className="source-note" role="status">Ausgewählte Spotify-Quellen werden geladen…</p>}
              <div className="novelty-control">
                <label htmlFor="novelty-preference">Bekannt vs. neu</label>
                <div className="novelty-range-labels">
                  <span>Mehr Bekanntes</span>
                  <output htmlFor="novelty-preference">
                    {noveltyPreference < 35 ? "Vertraut" : noveltyPreference > 65 ? "Neue Vorschläge" : "Ausgewogen"}
                  </output>
                  <span>Mehr Neues</span>
                </div>
                <input
                  id="novelty-preference"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={noveltyPreference}
                  onChange={(event) => setNoveltyPreference(Number(event.target.value))}
                  aria-valuetext={noveltyPreference < 35
                    ? "Mehr vertraute Songs"
                    : noveltyPreference > 65 ? "Mehr neue Vorschläge" : "Ausgewogene Mischung"}
                />
                <p className="source-note">
                  Nutzt gespeicherte Songs, Top-Tracks und Vorschläge als begrenzte Signale;
                  Spotify liefert keine vollständigen Abspielzahlen oder Hörhistorie.
                </p>
              </div>
            </div>
          )}

          {previewTracks.length > 0 ? (
            <>
              <div className="preview-heading">
                <h3>Vorschau vor dem Speichern</h3>
                <p>Entferne unpassende Titel. Die Vorschau füllt freie Plätze automatisch mit dem nächsten passenden Song.</p>
              </div>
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
              </div>

              <div className="track-list">
                {previewTracks.map((track, index) => (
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
                    <div className="track-reasons" aria-label={`Warum ${track.name} vorgeschlagen wird`}>
                      {track.reasonTags.map((tag) => (
                        <span className="reason-tag" key={tag} title={track.reason}>{tag}</span>
                      ))}
                    </div>
                    <div className="track-actions">
                      {track.external_urls?.spotify && (
                        <a
                          className="track-link"
                          href={track.external_urls.spotify}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`${track.name} auf Spotify öffnen`}
                        >↗</a>
                      )}
                      <button
                        className="track-remove"
                        type="button"
                        onClick={() => setRemovedTrackIds((current) => [...current, track.id])}
                        disabled={isCreating}
                        aria-label={`${track.name} entfernen`}
                      >
                        Entfernen
                      </button>
                    </div>
                  </article>
                ))}
              </div>
              <div className="preview-actions">
                <button
                  className="button button-primary create-button"
                  onClick={() => void createPlaylist()}
                  disabled={isCreating || !playlistName.trim() || previewTracks.length === 0}
                >
                  {isCreating ? <span className="spinner" /> : null}
                  {isCreating ? "Wird erstellt..." : `Öffentliche Playlist erstellen (${previewTracks.length})`}
                </button>
                <p className="playlist-visibility"><span aria-hidden="true">◉</span> Wird öffentlich erstellt und ist für andere Spotify-Nutzer sichtbar.</p>
              </div>
              {playlistUrl && (
                <div className="notice notice-success" role="status">
                  Playlist erstellt. <a href={playlistUrl} target="_blank" rel="noreferrer">Auf Spotify öffnen ↗</a>
                </div>
              )}
            </>
          ) : (
            <div className="empty-state">
              <span aria-hidden="true">✳</span>
              <p>{isAnalyzing
                ? "Wir laden Lieblingssongs, Playlists und deine Hörsignale..."
                : rankedTracks.length > 0
                  ? "Alle Titel aus der Vorschau entfernt."
                : analysis
                  ? hasPromptWarning
                    ? requestHint
                    : "Keine Titel passen zu dieser Quellenauswahl oder diesem Wunsch. Ändere die Filter und versuche es erneut."
                  : "Verbunden! Starte die Analyse, um dein Spotify-Konto zu laden."}</p>
            </div>
          )}
        </section>
      )}

      <footer className="footer-note">
        <p>Spotify liefert keine vollständigen lebenslangen Hörverläufe oder Wiedergabezähler. Der kostenlose Wunschfilter erkennt russische Musik nur näherungsweise anhand kyrillischer Schrift; Stimmungen und Genres werden nicht zuverlässig erkannt.</p>
        <nav className="footer-links" aria-label="Rechtliche Informationen">
          <button type="button" className="footer-link" onClick={() => setLegalPage("impressum")}>
            Impressum
          </button>
          <button type="button" className="footer-link" onClick={() => setLegalPage("datenschutz")}>
            Datenschutzerklärung
          </button>
        </nav>
        <span>SMART SHUFFLE <span aria-hidden="true">✳</span></span>
      </footer>
      <LegalDialog page={legalPage} onClose={() => setLegalPage(null)} />
    </main>
  );
}

export default App;
