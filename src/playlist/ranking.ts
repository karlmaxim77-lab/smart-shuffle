import type { PlaylistAnalysis, SpotifyTrack } from "../spotify/types";

export interface RankedTrack extends SpotifyTrack {
  score: number;
  reason: string;
  reasonTags: string[];
}

export interface RankingOptions {
  includeSavedTracks?: boolean;
  includeArtistTracks?: boolean;
  playlistIds?: string[];
  request?: string;
  noveltyPreference?: number;
}

export interface PromptSources {
  includeSavedTracks: boolean;
  includeArtistTracks: boolean;
  playlistIds: string[];
  matchedByPlaylistName: boolean;
  matchedPlaylistNames: string[];
}

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("de")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function trackKey(track: SpotifyTrack): string {
  const name = normalize(track.name).replace(/\b(?:\d{4}\s+)?remaster(?:ed)?\b/gu, "").trim();
  const artist = normalize(track.artists[0]?.name ?? track.artists[0]?.id ?? "");
  return name && artist ? `${name}|${artist}` : track.id;
}

function trackText(track: SpotifyTrack): string {
  return [
    track.name,
    track.album?.name ?? "",
    ...track.artists.map((artist) => artist.name)
  ].join(" ");
}

function isRussianRequest(request: string): boolean {
  return /\brussian\b|\brussisch\w*\b|русск/iu.test(request);
}

function isOnlyRussianRequest(request: string): boolean {
  const remaining = normalize(request)
    .replace(/\b(?:russian|russisch\p{L}*|русск\p{L}*)\b/gu, " ")
    .replace(/\b(?:nur|lied\p{L}*|song\p{L}*|track\p{L}*|musik|bitte|mach\p{L}*|erstelle\p{L}*|eine|playlist\p{L}*|fur|and|nimm|finde|only|mix\p{L}*|misch\p{L}*|kombinier\p{L}*|aus|alle|allen|all|samtliche|andere|anderen|mit|plus|und|lieblingssong\p{L}*|lieblingslied\p{L}*|favorit\p{L}*|gespeichert\p{L}*|top|kunstler\p{L}*|artist\p{L}*|konto|spotify)\b/gu, " ")
    .trim();
  return remaining.length === 0;
}

function requestTerms(request: string): string[] {
  const ignored = new Set([
    "nur", "only", "song", "songs", "lied", "lieder", "track", "tracks", "musik", "music",
    "bitte", "mach", "mache", "erstelle", "erstell", "eine", "einen", "einem", "aus",
    "alle", "allen", "all", "samtliche", "andere", "anderen", "playlist", "playlists",
    "playlisten", "mix", "mixe", "mischen", "mische", "kombiniere", "kombinieren", "mit",
    "und", "plus", "mein", "meine", "meinen", "meiner", "dein", "deine", "deinen", "deiner",
    "spotify", "konto", "favoriten", "lieblingssongs", "lieblingssong", "lieblingslieder",
    "lieblingslied", "gespeicherte", "gespeicherten"
  ]);
  const terms = normalize(request).split(/\s+/u)
    .filter((term) => term.length > 1 && !ignored.has(term));
  return terms.flatMap((term) => {
    if (term === "deutschrap") {
      return ["deutsch", "rap"];
    }
    if (term === "russischrap") {
      return ["russisch", "rap"];
    }
    const stem = term.replace(/(?:en|er|e|es|s)$/u, "");
    return [stem.length >= 3 ? stem : term];
  });
}

function playlistNameMatches(terms: string[], playlistName: string): boolean {
  const nameTerms = normalize(playlistName).split(/\s+/u)
    .map((term) => term.replace(/(?:en|er|e|es|s)$/u, ""));
  const normalizedName = normalize(playlistName);
  return terms.every((term) =>
    nameTerms.includes(term) || normalizedName.includes(term)
  );
}

export function getPromptSources(request: string, analysis: PlaylistAnalysis): PromptSources | null {
  const normalizedRequest = normalize(request);
  if (!normalizedRequest) {
    return null;
  }

  const includeSavedTracks = /\b(?:lieblingssong\p{L}*|lieblingslied\p{L}*|favorit\p{L}*|liked songs?|gespeichert\p{L}*)\b/u.test(normalizedRequest);
  const includeArtistTracks = /\b(?:top kunstler\p{L}*|top artists?|entdeckung\p{L}*)\b/u.test(normalizedRequest);
  const mentionsPlaylists = /\bplaylist\p{L}*\b/u.test(normalizedRequest);
  const asksForAllPlaylists = mentionsPlaylists && (
    /\b(?:alle|allen|all|samtliche|andere|anderen)\b.{0,40}\bplaylist\p{L}*\b/u.test(normalizedRequest)
    || /\bplaylist\p{L}*\b.{0,40}\b(?:alle|all|samtliche)\b/u.test(normalizedRequest)
    || (/\bplaylists\b|\bplaylisten\b/u.test(normalizedRequest)
      && /\b(?:mix\p{L}*|misch\p{L}*|kombinier\p{L}*|aus)\b/u.test(normalizedRequest))
  );

  if (asksForAllPlaylists || includeSavedTracks || includeArtistTracks) {
    return {
      includeSavedTracks,
      includeArtistTracks,
      playlistIds: asksForAllPlaylists ? analysis.playlists.map((playlist) => playlist.id) : [],
      matchedByPlaylistName: false,
      matchedPlaylistNames: []
    };
  }

  if (/\b(?:energiegeladen|energie|motivierend|motivation)\b/u.test(normalizedRequest)
    && /\b(?:gym|fitness|workout|training)\b/u.test(normalizedRequest)) {
    const gymPlaylists = analysis.playlists.filter((playlist) =>
      /\b(?:gym|fitness|workout|training)\b/u.test(normalize(playlist.name))
    );
    if (gymPlaylists.length === 0) {
      return null;
    }
    return {
      includeSavedTracks: false,
      includeArtistTracks: false,
      playlistIds: gymPlaylists.map((playlist) => playlist.id),
      matchedByPlaylistName: true,
      matchedPlaylistNames: gymPlaylists.map((playlist) => playlist.name)
    };
  }

  if (/(?:\bvon\b|artist\s*:|(?:titel|title|track|song)\s*:)/iu.test(request)) {
    return null;
  }

  const terms = requestTerms(request);
  if (terms.length === 0) {
    return null;
  }

  const matches = analysis.playlists.filter((playlist) =>
    playlistNameMatches(terms, playlist.name)
  );
  if (matches.length === 0) {
    return null;
  }

  return {
    includeSavedTracks: false,
    includeArtistTracks: false,
    playlistIds: matches.map((playlist) => playlist.id),
    matchedByPlaylistName: true,
    matchedPlaylistNames: matches.map((playlist) => playlist.name)
  };
}

function isSourceOnlyRequest(request: string): boolean {
  const remaining = normalize(request)
    .replace(/\b(?:mix\p{L}*|misch\p{L}*|kombinier\p{L}*|aus|alle|allen|all|samtliche|andere|anderen|playlist\p{L}*|spotify|konto|mit|und|plus|lieblingssong\p{L}*|lieblingslied\p{L}*|favorit\p{L}*|liked|songs?|gespeichert\p{L}*|vergess\p{L}*|lange|nicht|gehort\p{L}*|top|kunstler\p{L}*|artists?|entdeckung\p{L}*|nur|eine|meine|meinen|meiner|mein|deine|deinen|deiner|dein|bitte|mach\p{L}*|mache|erstelle\p{L}*|erstell\p{L}*)\b/gu, " ")
    .trim();
  return remaining.length === 0;
}

export function getLocalRequestHint(request: string, analysis?: PlaylistAnalysis): string {
  const value = request.trim();
  if (!value) {
    return "Kostenloser lokaler Filter, kein externer KI-Dienst.";
  }
  const promptSources = analysis ? getPromptSources(value, analysis) : null;
  if (promptSources?.matchedByPlaylistName) {
    return `Wunsch als Quell-Playlist erkannt: ${promptSources.matchedPlaylistNames.join(", ")}. Die Titel werden aus diesen Playlists genommen; die App kann deren Inhalt nicht selbst nach Genre oder Sprache pruefen.`;
  }
  if (promptSources?.includeSavedTracks && /\bvergess\p{L}*\b/u.test(normalize(value))) {
    return "Nutzt deine gespeicherten Lieblingssongs, die nicht unter den zuletzt gehörten Titeln auftauchen. Spotify stellt keinen vollständigen Hörverlauf bereit.";
  }
  if (isRussianRequest(value) && isOnlyRussianRequest(value)) {
    return "Russisch wird nur über kyrillische Schrift angenähert; andere kyrillische Sprachen können dabei sein und lateinische Schreibweisen fehlen.";
  }
  if (promptSources && isSourceOnlyRequest(value)) {
    const sources = [
      promptSources.includeSavedTracks ? "Lieblingssongs" : "",
      promptSources.playlistIds.length > 0 ? `${promptSources.playlistIds.length} Playlist(s)` : "",
      promptSources.includeArtistTracks ? "Top-Künstler" : ""
    ].filter(Boolean);
    return `Quellenwunsch erkannt: ${sources.join(" plus ") || "keine Quellen"}. Die Vorschau verwendet nur diese Quellen.`;
  }
  if (!isRussianRequest(value) && /(?:\bvon\b|artist\s*:)\s*.+/iu.test(value)) {
    return "Der lokale Filter sucht den genannten Künstlernamen in deinen Titeln.";
  }
  if (!isRussianRequest(value) && /(?:titel|title|track|song)\s*:\s*.+/iu.test(value)) {
    return "Der lokale Filter sucht das Stichwort im Titel.";
  }
  return "Wunsch nicht verstanden: Der lokale Filter kann diese Sprache-/Genre-Kombination nicht sicher erkennen. Es werden deshalb keine ungefilterten Titel angezeigt.";
}

function matchesLocalRequest(track: SpotifyTrack, request: string, promptSources: PromptSources | null): boolean {
  const value = request.trim();
  if (!value) {
    return true;
  }
  if (promptSources?.matchedByPlaylistName) {
    return true;
  }
  if (isRussianRequest(value)) {
    if (!isOnlyRussianRequest(value)) {
      return false;
    }
    return /\p{Script=Cyrillic}/u.test(trackText(track));
  }

  const artistMatch = value.match(/(?:\bvon\b|artist\s*:)\s*(.+)$/iu);
  if (artistMatch) {
    const query = normalize(artistMatch[1]);
    return track.artists.some((artist) => normalize(artist.name).includes(query));
  }

  const titleMatch = value.match(/(?:titel|title|track|song)\s*:\s*(.+)$/iu);
  if (titleMatch) {
    return normalize(track.name).includes(normalize(titleMatch[1]));
  }

  return Boolean(promptSources && isSourceOnlyRequest(value));
}

export function rankCandidates(
  analysis: PlaylistAnalysis,
  options: RankingOptions = {}
): RankedTrack[] {
  const recentKeys = new Set(analysis.recentlyPlayed.map(trackKey));
  const topTrackKeys = new Set(analysis.topTracks.map(trackKey));
  const topArtistIds = new Set(analysis.topArtists.map((artist) => artist.id));
  const savedTrackKeys = new Set(analysis.savedTracks.map(trackKey));
  const artistTrackKeys = new Set(analysis.artistTracks.map(trackKey));
  const noveltyPreference = Math.max(0, Math.min(100, options.noveltyPreference ?? 50));
  const promptSources = getPromptSources(options.request ?? "", analysis);
  const selectedPlaylistIds = promptSources
    ? new Set(promptSources.playlistIds)
    : options.playlistIds === undefined
    ? undefined
    : new Set(options.playlistIds);
  const candidates = new Map<string, { track: SpotifyTrack; sources: string[] }>();
  const candidateSources = [
    ...(promptSources
      ? promptSources.includeArtistTracks ? analysis.artistTracks.map((track) => ({ track, source: "Top-Künstler" })) : []
      : options.includeArtistTracks === false ? [] : analysis.artistTracks.map((track) => ({ track, source: "Top-Künstler" }))),
    ...(promptSources
      ? promptSources.includeSavedTracks ? analysis.savedTracks.map((track) => ({ track, source: "Lieblingssongs" })) : []
      : options.includeSavedTracks === false ? [] : analysis.savedTracks.map((track) => ({ track, source: "Lieblingssongs" }))),
    ...analysis.playlists
      .filter((playlist) => selectedPlaylistIds === undefined || selectedPlaylistIds.has(playlist.id))
      .flatMap((playlist) => playlist.tracks.map((track) => ({ track, source: `Playlist ${playlist.name}` })))
  ];

  for (const { track, source } of candidateSources) {
    const key = trackKey(track);
    if (!track.id || !track.uri || recentKeys.has(key)) {
      continue;
    }
    const candidate = candidates.get(key);
    if (candidate) {
      if (!candidate.sources.includes(source)) {
        candidate.sources.push(source);
      }
    } else {
      candidates.set(key, { track, sources: [source] });
    }
  }

  return [...candidates.values()]
    .map(({ track, sources }) => {
      const key = trackKey(track);
      const isTopTrack = topTrackKeys.has(key);
      const matchesTopArtist = track.artists.some((artist) => topArtistIds.has(artist.id));
      const isSaved = savedTrackKeys.has(key);
      const isNewSuggestion = artistTrackKeys.has(key) && !isTopTrack && !isSaved;
      const familiaritySignal = isTopTrack || isSaved ? -1 : isNewSuggestion ? 1 : 0;
      const noveltyAdjustment = ((noveltyPreference - 50) / 50) * 40 * familiaritySignal;
      const score = (isTopTrack ? -40 : 20) + (matchesTopArtist ? 20 : 0) + (isSaved ? 0 : 10) + noveltyAdjustment;
      const reason = isTopTrack
        ? "In deinen Top-Tracks - deshalb niedriger eingestuft."
        : matchesTopArtist
          ? "Aus dem Katalog eines deiner Top-Künstler und nicht in deinen Top-Tracks."
          : "Gespeichert, aber nicht in deinen Top-Tracks.";
      const playlistSource = sources.find((source) => source.startsWith("Playlist "));
      const reasonTags = [
        isTopTrack
          ? "Aus deinen Top-Tracks"
          : playlistSource
            ? `Aus ${playlistSource}`
            : isSaved
              ? "Aus deinen Lieblingssongs"
              : "Neue Empfehlung",
        ...(options.request?.trim()
          && !isSourceOnlyRequest(options.request)
          && !promptSources?.matchedByPlaylistName
          && matchesLocalRequest(track, options.request, promptSources)
          ? ["Passend zum Prompt"]
          : [])
      ];

      return { ...track, score, reason, reasonTags };
    })
    .filter((track) => matchesLocalRequest(track, options.request ?? "", promptSources))
    .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));
}

export function selectPreviewTracks(
  rankedTracks: RankedTrack[],
  count: number,
  removedTrackIds: string[] = []
): RankedTrack[] {
  const removed = new Set(removedTrackIds);
  return rankedTracks
    .filter((track) => !removed.has(track.id))
    .slice(0, Math.max(0, count));
}
