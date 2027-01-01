import { useEffect, useMemo, useRef, useState } from "react";
import { PlaylistExportError, resetSpotifyQuotaState, SpotifyRequestError } from "./spotify/api";
import { createSpotifyClient } from "./spotify/client";
import { disconnectSpotify, finishSpotifyLogin, startSpotifyLogin } from "./spotify/auth";
import { getLocalRequestHint, getPromptSources, rankCandidates, selectPreviewTracks } from "./playlist/ranking";
import { readBlockedTracks, saveBlockedTracks, toBlockedTrack, type BlockedTrack } from "./playlist/blocklist";
import { createDefaultGroupMembers, readGroupMembers, saveGroupMembers, type GroupMember } from "./playlist/groupPreferences";
import { parsePromptIntent } from "./playlist/promptIntent";
import { createMockAnalysis } from "./spotify/mock";
import type { PlaylistAnalysis, SpotifyTrack } from "./spotify/types";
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
  const [mockMode, setMockMode] = useState(import.meta.env.VITE_MOCK_MODE === "true");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isLoadingSources, setIsLoadingSources] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");
  const [manualQuotaRetry, setManualQuotaRetry] = useState(false);
  const [analysis, setAnalysis] = useState<PlaylistAnalysis | null>(null);
  const [artistSearchResults, setArtistSearchResults] = useState<{ artistName: string; tracks: SpotifyTrack[] } | null>(null);
  const [isSearchingArtist, setIsSearchingArtist] = useState(false);
  const [includeSavedTracks, setIncludeSavedTracks] = useState(false);
  const [includeArtistTracks, setIncludeArtistTracks] = useState(false);
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<string[]>([]);
  const [request, setRequest] = useState("");
  const [noveltyPreference, setNoveltyPreference] = useState(50);
  const [trackCount, setTrackCount] = useState(30);
  const [autoFill, setAutoFill] = useState(true);
  const [excludeExplicit, setExcludeExplicit] = useState(false);
  const [hardLanguage, setHardLanguage] = useState<"any" | "de" | "en" | "ru">("any");
  const [hardGenre, setHardGenre] = useState("any");
  const [vibe, setVibe] = useState<"balanced" | "chill" | "energetic">("balanced");
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>(readGroupMembers);
  const [copyStatus, setCopyStatus] = useState("");
  const [blockedTracks, setBlockedTracks] = useState<BlockedTrack[]>(readBlockedTracks);
  const [removedTrackIds, setRemovedTrackIds] = useState<string[]>([]);
  const [playlistName, setPlaylistName] = useState("Smart Shuffle");
  const [playlistDescription, setPlaylistDescription] = useState(
    "Eine individuelle Auswahl aus deinen Lieblingssongs, Playlists und Musikentdeckungen."
  );
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [partialExport, setPartialExport] = useState<PlaylistExportError | null>(null);
  const [dryRunReady, setDryRunReady] = useState(false);
  const [mockPlaylistCreated, setMockPlaylistCreated] = useState(false);
  const spotifyClient = useMemo(() => createSpotifyClient(clientId, mockMode), [mockMode]);
  const canUseApp = connected || mockMode;
  const [legalPage, setLegalPage] = useState<LegalPage | null>(null);
  const callbackHandled = useRef(false);
  const sourceLoadVersion = useRef(0);
  const artistSearchVersion = useRef(0);
  const pendingSourceLoads = useRef(new Set<string>());

  const artistSearchName = analysis
    ? parsePromptIntent(request, analysis.playlists).filters.artistName
    : undefined;
  const currentArtistSearch = artistSearchResults?.artistName === artistSearchName
    ? artistSearchResults
    : null;
  const rankingAnalysis = analysis && currentArtistSearch
    ? {
      ...analysis,
      artistTracks: [...currentArtistSearch.tracks, ...analysis.artistTracks]
    }
    : analysis;

  const rankedTracks = useMemo(() => rankingAnalysis ? rankCandidates(rankingAnalysis, {
    includeSavedTracks,
    includeArtistTracks,
    playlistIds: selectedPlaylistIds,
    request,
    noveltyPreference,
    excludeExplicit,
    hardFilters: {
      ...(hardLanguage !== "any" ? { language: hardLanguage } : {}),
      ...(hardGenre !== "any" ? { genre: hardGenre } : {})
    },
    blockedTrackIds: blockedTracks.map((track) => track.id),
    softPreferences: {
      vibe,
      groupPeople: groupMembers
    }
  }) : [], [
    rankingAnalysis, blockedTracks, excludeExplicit, hardGenre, hardLanguage, includeArtistTracks, includeSavedTracks,
    groupMembers, noveltyPreference, request, selectedPlaylistIds, vibe
  ]);
  const previewTracks = useMemo(
    () => selectPreviewTracks(rankedTracks, trackCount, removedTrackIds, autoFill),
    [autoFill, rankedTracks, removedTrackIds, trackCount]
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
  const isSpotifyRateLimit = /QUOTA_EXCEEDED|HTTP 429/iu.test(error);

  function groupMatchSuffix(track: { reasonTags: string[] }): string {
    const matches = track.reasonTags.filter((tag) => tag.startsWith("Match zu "));
    return matches.length > 0 ? ` (${matches.join(", ")})` : "";
  }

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
    setPartialExport(null);
    setDryRunReady(false);
    setMockPlaylistCreated(false);
    setCopyStatus("");
  }, [
    autoFill, excludeExplicit, hardGenre, hardLanguage, includeArtistTracks, includeSavedTracks, noveltyPreference,
    groupMembers, playlistDescription, playlistName, removedTrackIds,
    request, selectedPlaylistIds, trackCount, vibe
  ]);

  useEffect(() => {
    setRemovedTrackIds([]);
  }, [analysis, includeArtistTracks, includeSavedTracks, noveltyPreference, request, selectedPlaylistIds, excludeExplicit, hardGenre, hardLanguage, blockedTracks, vibe, groupMembers]);

  useEffect(() => {
    saveBlockedTracks(blockedTracks);
  }, [blockedTracks]);

  useEffect(() => {
    saveGroupMembers(groupMembers);
  }, [groupMembers]);

  function startDemo(): void {
    sourceLoadVersion.current += 1;
    artistSearchVersion.current += 1;
    disconnectSpotify();
    setConnected(false);
    setMockMode(true);
    const demo = createMockAnalysis();
    setAnalysis(demo);
    setSelectedPlaylistIds(demo.playlists.map((playlist) => playlist.id));
    setIncludeSavedTracks(true);
    setIncludeArtistTracks(false);
    setRemovedTrackIds([]);
    setPlaylistUrl("");
    setError("");
    setManualQuotaRetry(false);
    setDryRunReady(false);
    setPartialExport(null);
    setMockPlaylistCreated(false);
    setCopyStatus("");
    setIsAnalyzing(false);
    setIsLoadingSources(false);
    setIsSearchingArtist(false);
    setArtistSearchResults(null);
  }

  useEffect(() => {
    if (!analysis) {
      return;
    }
    const tasks: Promise<void>[] = [];
    const accountId = analysis.accountId;
    const pending = pendingSourceLoads.current;
    const savedKey = `${accountId}:saved`;
    if (!artistSearchName && effectiveSavedTracks && !analysis.savedTracksLoaded && !pending.has(savedKey)) {
      pending.add(savedKey);
      tasks.push(spotifyClient.loadSavedTracks(accountId).then((savedTracks) => {
        setAnalysis((current) => current?.accountId === accountId
          ? { ...current, savedTracks, savedTracksLoaded: true }
          : current);
      }).finally(() => pending.delete(savedKey)));
    }
    const needsFavoriteHistory = !artistSearchName && effectiveSavedTracks
      && /vergess|lange nicht|haven.t listened|not listened|long while/iu.test(request);
    const historyKey = `${accountId}:history`;
    if (needsFavoriteHistory && !analysis.recentlyPlayedLoaded && !pending.has(historyKey)) {
      pending.add(historyKey);
      tasks.push(spotifyClient.loadFavoriteHistory(accountId).then((recentlyPlayed) => {
        setAnalysis((current) => current?.accountId === accountId
          ? { ...current, recentlyPlayed, recentlyPlayedLoaded: true }
          : current);
      }).finally(() => pending.delete(historyKey)));
    }
    const artistKey = `${accountId}:artists`;
    if (!artistSearchName && effectiveArtistTracks && !analysis.artistRecommendationsLoaded && !pending.has(artistKey)) {
      pending.add(artistKey);
      tasks.push(spotifyClient.loadArtistRecommendations(accountId).then((recommendations) => {
        setAnalysis((current) => current?.accountId === accountId
          ? { ...current, ...recommendations, artistRecommendationsLoaded: true }
          : current);
      }).finally(() => pending.delete(artistKey)));
    }
    const selectedPlaylists = analysis.playlists.filter((playlist) =>
      !artistSearchName
        && effectivePlaylistIds.includes(playlist.id)
        && !playlist.tracksLoaded
        && playlist.snapshotId
        && !pending.has(`${accountId}:playlist:${playlist.id}`)
    );
    for (const playlist of selectedPlaylists) {
      const playlistKey = `${accountId}:playlist:${playlist.id}`;
      pending.add(playlistKey);
      tasks.push(spotifyClient.loadPlaylistTracks(accountId, {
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
    artistSearchName,
    request,
    spotifyClient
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
    artistSearchVersion.current += 1;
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
    setIsSearchingArtist(false);
    setArtistSearchResults(null);
  }

  async function analyze(): Promise<void> {
    if (isAnalyzing || isLoadingSources) return;
    const loadVersion = ++sourceLoadVersion.current;
    artistSearchVersion.current += 1;
    setError("");
    setManualQuotaRetry(false);
    setIsLoadingSources(false);
    setAnalysis(null);
    setArtistSearchResults(null);
    setIsSearchingArtist(false);
    setIncludeSavedTracks(false);
    setIncludeArtistTracks(false);
    setSelectedPlaylistIds([]);
    setPlaylistUrl("");
    setIsAnalyzing(true);
    try {
      const result = await spotifyClient.analyze();
      if (sourceLoadVersion.current !== loadVersion) return;
      setSelectedPlaylistIds(mockMode ? result.playlists.map((playlist) => playlist.id) : []);
      setIncludeSavedTracks(mockMode);
      setAnalysis(result);
    } catch (reason: unknown) {
      if (sourceLoadVersion.current !== loadVersion) return;
      setError(reason instanceof Error ? reason.message : "Die Spotify-Daten konnten nicht geladen werden.");
      setManualQuotaRetry(reason instanceof SpotifyRequestError
        && reason.reason === "QUOTA_EXCEEDED"
        && reason.retryAfterSeconds === undefined);
    } finally {
      if (sourceLoadVersion.current === loadVersion) {
        setIsAnalyzing(false);
      }
    }
  }

  async function searchArtist(): Promise<void> {
    if (!analysis || !artistSearchName || isSearchingArtist) return;
    const searchVersion = ++artistSearchVersion.current;
    const artistName = artistSearchName;
    setIsSearchingArtist(true);
    setArtistSearchResults(null);
    setError("");
    try {
      const tracks = await spotifyClient.searchArtistTracks(analysis.accountId, artistName);
      if (artistSearchVersion.current === searchVersion) {
        setArtistSearchResults({ artistName, tracks });
      }
    } catch (reason: unknown) {
      if (artistSearchVersion.current === searchVersion) {
        setError(reason instanceof Error ? reason.message : "Die Spotify-Künstlersuche ist fehlgeschlagen.");
      }
    } finally {
      if (artistSearchVersion.current === searchVersion) {
        setIsSearchingArtist(false);
      }
    }
  }

  async function createPlaylist(): Promise<void> {
    setError("");
    setManualQuotaRetry(false);
    setPartialExport(null);
    setIsCreating(true);
    try {
      const result = await spotifyClient.createPlaylist(
        playlistName.trim(),
        playlistDescription.trim(),
        previewTracks
      );
      setPlaylistUrl(result.url ?? "");
      setMockPlaylistCreated(result.isMock);
    } catch (reason: unknown) {
      if (reason instanceof PlaylistExportError) {
        setPartialExport(reason);
      }
      setError(reason instanceof Error ? reason.message : "Die Spotify-Playlist konnte nicht erstellt werden.");
    } finally {
      setIsCreating(false);
    }
  }

  function prepareDryRun(): void {
    setError("");
    if (!playlistName.trim()) {
      setError("Bitte gib einen Playlist-Namen ein.");
      return;
    }
    if (!playlistDescription.trim()) {
      setError("Bitte gib eine Playlist-Beschreibung ein.");
      return;
    }
    if (previewTracks.length === 0) {
      setError("Wähle mindestens einen Titel für den Export aus.");
      return;
    }
    setDryRunReady(true);
  }

  function exportLocal(format: "json" | "text"): void {
    const content = format === "json"
      ? JSON.stringify({
        app: "Smart Shuffle",
        generatedAt: new Date().toISOString(),
        name: playlistName.trim(),
        description: playlistDescription.trim(),
        members: groupMembers,
        tracks: previewTracks.map(({ id, uri, name, artists, explicit, reasonTags }) => ({
          id,
          uri,
          name,
          artists: artists.map((artist) => artist.name),
          explicit: explicit ?? null,
          reasonTags
        }))
      }, null, 2)
      : previewTracks.map((track) => (
        `${track.name} — ${track.artists.map((artist) => artist.name).join(", ")}${groupMatchSuffix(track)}`
      )).join("\n");
    const blob = new Blob([content], { type: format === "json" ? "application/json" : "text/plain" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${playlistName.trim().replace(/[^a-z0-9-_]+/giu, "-") || "smart-shuffle"}.${format}`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  function blockTrack(track: SpotifyTrack): void {
    setBlockedTracks((current) => current.some((blocked) => blocked.id === track.id)
      ? current
      : [...current, toBlockedTrack(track)]);
    setRemovedTrackIds((current) => current.includes(track.id) ? current : [...current, track.id]);
  }

  function updateGroupMember(memberId: string, updates: Partial<GroupMember>): void {
    setGroupMembers((current) => current.map((member) =>
      member.id === memberId ? { ...member, ...updates } : member
    ));
  }

  function addGroupMember(): void {
    setGroupMembers((current) => {
      const number = current.length + 1;
      return [
        ...current,
        { id: `person-${Date.now()}-${number}`, name: `Person ${number}`, weight: 1, artists: [], genres: [] }
      ];
    });
  }

  async function copyTrackList(): Promise<void> {
    const text = previewTracks.map((track, index) => (
      `${String(index + 1).padStart(2, "0")}. ${track.name} — ${track.artists.map((artist) => artist.name).join(", ")}${groupMatchSuffix(track)}`
    )).join("\n");
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Die Zwischenablage ist in diesem Browser nicht verfügbar.");
      }
      await navigator.clipboard.writeText(text);
      setCopyStatus("Songliste in die Zwischenablage kopiert.");
      setError("");
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Die Songliste konnte nicht kopiert werden.");
      setCopyStatus("");
    }
  }

  function togglePlaylist(playlistId: string): void {
    setSelectedPlaylistIds((current) => current.includes(playlistId)
      ? current.filter((id) => id !== playlistId)
      : [...current, playlistId]);
  }

  function changeRequest(value: string): void {
    artistSearchVersion.current += 1;
    setArtistSearchResults(null);
    setIsSearchingArtist(false);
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
        <label className="mock-toggle">
          <input
            type="checkbox"
            checked={mockMode}
            onChange={(event) => {
              if (event.target.checked) {
                startDemo();
              } else {
                setMockMode(false);
                setAnalysis(null);
                setError("");
                setPlaylistUrl("");
              }
            }}
          />
          Demo-Modus
        </label>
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
            {!canUseApp ? (
              <>
                <button
                  className="button button-primary"
                  onClick={() => void connect()}
                  disabled={!spotifyConfigured}
                  title={spotifyConfigured ? undefined : "VITE_SPOTIFY_CLIENT_ID ist noch nicht konfiguriert."}
                >
                  <span className="spotify-mark" aria-hidden="true">◉</span>
                  {spotifyConfigured ? "Mit Spotify verbinden" : "Spotify noch nicht konfiguriert"}
                </button>
                <button className="button button-quiet" onClick={startDemo} type="button">
                  Demo ausprobieren
                </button>
              </>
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
                {!mockMode && (
                  <button className="button button-quiet" onClick={startDemo} type="button">
                    Demo nutzen
                  </button>
                )}
                {connected && <button className="button button-quiet" onClick={disconnect}>Trennen</button>}
              </>
            )}
          </div>
          <p className="privacy-note">
            <span aria-hidden="true">⌑</span>
            {mockMode
              ? "Demo-Daten bleiben lokal im Browser; es wird kein Spotify-Konto verwendet."
              : connected
                ? "Mit Spotify per PKCE verbunden. Dein Spotify-Passwort wird nicht mit dieser App geteilt."
                : spotifyConfigured
                  ? "Spotify ist bereit. Verbinde dein Konto per PKCE; dein Passwort bleibt bei Spotify."
                  : "Spotify-Login wird nach Einrichtung der Client-ID verfügbar."}
          </p>
        </div>

      </section>

      {error && (
        <div className="notice notice-error" role="alert">
          <span>{error}</span>
          {isSpotifyRateLimit && (
            <div className="quota-actions">
              <p>Das Limit wird von Spotify verwaltet. Du kannst die Playlist-Auswahl trotzdem mit Beispieldaten erstellen und lokal exportieren.</p>
              <button className="button button-quiet" type="button" onClick={startDemo}>
                Mit Beispieldaten weiterarbeiten
              </button>
            </div>
          )}
          {manualQuotaRetry && (
            <button
              className="quota-retry-button"
              type="button"
              onClick={() => {
                resetSpotifyQuotaState();
                setManualQuotaRetry(false);
                void analyze();
              }}
            >
              Sperre manuell aufheben und Analyse erneut starten
            </button>
          )}
        </div>
      )}
      {mockMode && <p className="notice notice-demo" role="status">Demo-Modus aktiv: realistische Beispieldaten, keine Spotify-Anfragen und kein echter Playlist-Export.</p>}

      {canUseApp && (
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
                <p>{analysis.profile?.displayName ? `Profil: ${analysis.profile.displayName} · ` : ""}{analysis.savedTracks.length} Lieblingssongs geladen; {analysis.playlists.length} Playlists mit Metadaten. Playlist-Titel werden erst bei Auswahl geladen.</p>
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
                <strong>{artistSearchName ? "Katalogsuche:" : "Aktive Quellen:"}</strong>{" "}
                {artistSearchName ? artistSearchName : [
                    includeSavedTracks ? `Lieblingssongs (${analysis.savedTracks.length})` : "",
                    ...analysis.playlists
                      .filter((playlist) => selectedPlaylistIds.includes(playlist.id))
                      .map((playlist) => `${playlist.name} (${playlist.trackCount ?? playlist.tracks.length})`),
                    includeArtistTracks ? "neue Titel deiner Top-Künstler" : ""
                  ].filter(Boolean).join(", ") || "keine ausgewählt"}
              </p>
              <div className="request-control">
                <label htmlFor="music-query">Künstler, Playlist oder Wunsch</label>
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
                <div className="query-input">
                  <input
                    id="music-query"
                    type="search"
                    maxLength={160}
                    value={request}
                    onChange={(event) => changeRequest(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && artistSearchName) {
                        event.preventDefault();
                        void searchArtist();
                      }
                    }}
                    placeholder="z. B. Bruno Mars, Night Drive oder Deutschrap"
                  />
                  {artistSearchName && (
                    <button
                      className="button button-primary query-search-button"
                      type="button"
                      onClick={() => void searchArtist()}
                      disabled={isSearchingArtist}
                    >
                      {isSearchingArtist ? "Sucht…" : "Künstler suchen"}
                    </button>
                  )}
                </div>
              </div>
              <p className={`source-note ${hasPromptWarning ? "request-warning" : ""}`} role="status">
                {isSearchingArtist
                  ? `Spotify sucht nach „${artistSearchName}“…`
                  : currentArtistSearch
                    ? `${currentArtistSearch.tracks.length} Titel von „${currentArtistSearch.artistName}“ gefunden.`
                    : requestHint}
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
              <details className="advanced-settings">
                <summary>Filter, Gruppen-Match und Sperrliste</summary>
                <div className="preference-panel">
                  <div>
                    <h3>Harte Filter</h3>
                    <p>Explizite Titel werden bei Aktivierung konsequent ausgeschlossen. Sprach- und Genre-Wünsche nutzen verfügbare Spotify-Metadaten als Näherung.</p>
                  </div>
                  <label className="source-option">
                    <input
                      type="checkbox"
                      checked={excludeExplicit}
                      onChange={(event) => setExcludeExplicit(event.target.checked)}
                    />
                    <span>Explizite Titel ausschließen</span>
                  </label>
                  <div className="hard-filter-controls">
                    <label>
                      <span>Sprache</span>
                      <select value={hardLanguage} onChange={(event) => setHardLanguage(event.target.value as typeof hardLanguage)}>
                        <option value="any">Alle / kein harter Filter</option>
                        <option value="de">Deutsch (Signalfilter)</option>
                        <option value="en">Englisch (Signalfilter)</option>
                        <option value="ru">Russisch (Kyrillisch / Genre)</option>
                      </select>
                    </label>
                    <label>
                      <span>Genre</span>
                      <select value={hardGenre} onChange={(event) => setHardGenre(event.target.value)}>
                        <option value="any">Alle / kein harter Filter</option>
                        {["rap", "pop", "rock", "metal", "jazz", "techno", "indie", "soul", "country", "classical"].map((genre) => (
                          <option value={genre} key={genre}>{genre[0].toLocaleUpperCase("de") + genre.slice(1)}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="soft-preferences">
                    <h3>Weiche Präferenzen</h3>
                    <label>
                      <span>Vibe (Match wird bevorzugt, nicht garantiert)</span>
                      <select value={vibe} onChange={(event) => setVibe(event.target.value as typeof vibe)}>
                        <option value="balanced">Ausgewogen</option>
                        <option value="chill">Entspannt / Chill</option>
                        <option value="energetic">Energiegeladen</option>
                      </select>
                    </label>
                  </div>
                  <div className="group-editor">
                    <div className="group-editor-heading">
                      <div>
                        <h3>Gruppen-Match</h3>
                        <p>Künstler und Genres sind weiche Präferenzen. Das Gewicht beeinflusst, wie stark ein Treffer für diese Person zählt.</p>
                      </div>
                      <div className="group-editor-actions">
                        <button type="button" className="text-button" onClick={() => setGroupMembers(createDefaultGroupMembers())}>Zurücksetzen</button>
                        <button type="button" className="text-button" onClick={addGroupMember}>+ Person</button>
                      </div>
                    </div>
                    {groupMembers.map((member) => (
                      <div className="group-member" key={member.id}>
                        <div className="group-member-heading">
                          <label>
                            <span>Name</span>
                            <input
                              maxLength={32}
                              value={member.name}
                              onChange={(event) => updateGroupMember(member.id, { name: event.target.value })}
                            />
                          </label>
                          <label className="weight-control">
                            <span>Gewichtung <output>{member.weight}/5</output></span>
                            <input
                              type="range"
                              min={1}
                              max={5}
                              step={1}
                              value={member.weight}
                              onChange={(event) => updateGroupMember(member.id, { weight: Number(event.target.value) })}
                              aria-label={`${member.name} Gewichtung`}
                            />
                          </label>
                          {groupMembers.length > 1 && (
                            <button
                              type="button"
                              className="remove-member"
                              onClick={() => setGroupMembers((current) => current.filter((item) => item.id !== member.id))}
                              aria-label={`${member.name} entfernen`}
                            >Entfernen</button>
                          )}
                        </div>
                        <div className="group-member-fields">
                          <label>
                            <span>Lieblingskünstler (Komma-getrennt)</span>
                            <input
                              value={member.artists.join(", ")}
                              onChange={(event) => updateGroupMember(member.id, {
                                artists: event.target.value.split(",").map((artist) => artist.trim()).filter(Boolean)
                              })}
                              placeholder="z. B. Nova Lane, Mira Sol"
                            />
                          </label>
                          <label>
                            <span>Genres (Komma-getrennt)</span>
                            <input
                              value={member.genres.join(", ")}
                              onChange={(event) => updateGroupMember(member.id, {
                                genres: event.target.value.split(",").map((genre) => genre.trim()).filter(Boolean)
                              })}
                              placeholder="z. B. Pop, Rap"
                            />
                          </label>
                        </div>
                      </div>
                    ))}
                    <p className="source-note">Gruppenprofile werden lokal auf diesem Gerät gespeichert; es werden keine weiteren Spotify-Konten angemeldet.</p>
                  </div>
                  <details className="blocklist-panel">
                    <summary>Nie wieder vorschlagen ({blockedTracks.length})</summary>
                    {blockedTracks.length > 0 ? blockedTracks.map((track) => (
                      <div className="blocked-track" key={track.id}>
                        <span>{track.name} — {track.artist}</span>
                        <button className="text-button" type="button" onClick={() => setBlockedTracks((current) => current.filter((item) => item.id !== track.id))}>Zulassen</button>
                      </div>
                    )) : <p className="source-note">Noch keine Titel gesperrt.</p>}
                  </details>
                </div>
              </details>
            </div>
          )}

          {previewTracks.length > 0 ? (
            <>
              <div className="preview-heading">
                <h3>Vorschau vor dem Speichern</h3>
                <p>Prüfe Gründe und Filter. Die weichen Präferenzen beeinflussen die Reihenfolge, harte Filter schließen Titel aus.</p>
              </div>
              <div className="curation-bar">
                <strong>{previewTracks.length} / {trackCount} gewählt</strong>
                <label className="count-control">
                  <span>Zielgröße</span>
                  <select value={trackCount} onChange={(event) => setTrackCount(Number(event.target.value))}>
                    {[20, 30, 40, 50].map((size) => <option key={size} value={size}>{size}</option>)}
                  </select>
                </label>
                <label className="autofill-control">
                  <input type="checkbox" checked={autoFill} onChange={(event) => setAutoFill(event.target.checked)} />
                  Rest automatisch auffüllen
                </label>
                <span className="curation-hint">{autoFill ? "Entfernen setzt den nächsten passenden Titel ein." : "Ersetzen ist deaktiviert; die Auswahl kann unter dem Ziel bleiben."}</span>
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
                <label className="description-control">
                  <span>Beschreibung</span>
                  <input maxLength={300} value={playlistDescription} onChange={(event) => setPlaylistDescription(event.target.value)} />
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
                        aria-label={`${track.name} ersetzen`}
                      >
                        Ersetzen
                      </button>
                      <button
                        className="track-block"
                        type="button"
                        onClick={() => blockTrack(track)}
                        disabled={isCreating}
                        aria-label={`${track.name} nie wieder vorschlagen`}
                      >
                        Nie wieder
                      </button>
                    </div>
                  </article>
                ))}
              </div>
              <div className="preview-actions">
                <button
                  className="button button-primary create-button"
                  onClick={prepareDryRun}
                  disabled={isCreating || !playlistName.trim() || previewTracks.length === 0}
                >
                  Export prüfen
                </button>
                <button type="button" className="button button-quiet" onClick={() => exportLocal("json")}>JSON herunterladen</button>
                <button type="button" className="button button-quiet" onClick={() => exportLocal("text")}>Text herunterladen</button>
                <button type="button" className="button button-quiet" onClick={() => void copyTrackList()}>Liste kopieren</button>
                <p className="playlist-visibility"><span aria-hidden="true">◉</span> Der Prüfschritt veröffentlicht noch nichts. Spotify-Playlists sind öffentlich.</p>
              </div>
              {copyStatus && <p className="source-note copy-status" role="status">{copyStatus}</p>}
              {dryRunReady && (
                <div className="dry-run-panel" role="status">
                  <h3>Export-Prüfung</h3>
                  <p><strong>{playlistName.trim()}</strong> · {previewTracks.length} Titel</p>
                  <p>{playlistDescription.trim()}</p>
                  <p>{mockMode
                    ? "Demo-Modus: Es wird kein Spotify-Export ausgeführt."
                    : "Beim Bestätigen wird eine öffentliche Playlist erstellt. Titel werden in Batches von höchstens 100 gesendet."}</p>
                  <button
                    className="button button-primary create-button"
                    onClick={() => void createPlaylist()}
                    disabled={isCreating}
                  >
                    {isCreating ? <span className="spinner" /> : null}
                    {isCreating ? "Wird verarbeitet..." : mockMode ? "Demo-Export ausführen" : "Jetzt veröffentlichen"}
                  </button>
                </div>
              )}
              {playlistUrl && (
                <div className="notice notice-success" role="status">
                  Playlist erstellt. <a href={playlistUrl} target="_blank" rel="noreferrer">Auf Spotify öffnen ↗</a>
                </div>
              )}
              {mockPlaylistCreated && <div className="notice notice-demo" role="status">Demo-Export abgeschlossen. Es wurde keine Spotify-Playlist veröffentlicht; nutze JSON/Text für einen lokalen Export.</div>}
              {partialExport && (
                <div className="notice notice-error" role="status">
                  Teilweiser Export: {partialExport.addedCount} von {partialExport.totalCount} Titeln hinzugefügt.
                  <a href={partialExport.playlistUrl} target="_blank" rel="noreferrer">Playlist auf Spotify öffnen ↗</a>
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
                  : "Starte die Analyse, um die Beispieldaten oder dein Spotify-Konto zu laden."}</p>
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
