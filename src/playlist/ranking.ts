import type { PlaylistAnalysis, SpotifyTrack } from "../spotify/types";

export interface RankedTrack extends SpotifyTrack {
  score: number;
  reason: string;
}

export interface RankingOptions {
  includeSavedTracks?: boolean;
  includeArtistTracks?: boolean;
  playlistIds?: string[];
  request?: string;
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
    .replace(/\b(?:nur|lied\p{L}*|song\p{L}*|track\p{L}*|musik|bitte|mach\p{L}*|erstelle\p{L}*|eine|playlist|playlists|fur|and|nimm|finde|only)\b/gu, " ")
    .trim();
  return remaining.length === 0;
}

export function getLocalRequestHint(request: string): string {
  const value = request.trim();
  if (!value) {
    return "Kostenloser lokaler Filter, kein externer KI-Dienst.";
  }
  if (isRussianRequest(value) && isOnlyRussianRequest(value)) {
    return "Russisch wird nur über kyrillische Schrift angenähert; andere kyrillische Sprachen können dabei sein und lateinische Schreibweisen fehlen.";
  }
  if (!isRussianRequest(value) && /(?:\bvon\b|artist\s*:)\s*.+/iu.test(value)) {
    return "Der lokale Filter sucht den genannten Künstlernamen in deinen Titeln.";
  }
  if (!isRussianRequest(value) && /(?:titel|title|track|song)\s*:\s*.+/iu.test(value)) {
    return "Der lokale Filter sucht das Stichwort im Titel.";
  }
  return "Wunsch nicht verstanden: Der lokale Filter kann diese Sprache-/Genre-Kombination nicht sicher erkennen. Es werden deshalb keine ungefilterten Titel angezeigt.";
}

function matchesLocalRequest(track: SpotifyTrack, request: string): boolean {
  const value = request.trim();
  if (!value) {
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

  return false;
}

export function rankCandidates(
  analysis: PlaylistAnalysis,
  options: RankingOptions = {}
): RankedTrack[] {
  const recentKeys = new Set(analysis.recentlyPlayed.map(trackKey));
  const topTrackKeys = new Set(analysis.topTracks.map(trackKey));
  const topArtistIds = new Set(analysis.topArtists.map((artist) => artist.id));
  const savedTrackKeys = new Set(analysis.savedTracks.map(trackKey));
  const selectedPlaylistIds = options.playlistIds === undefined
    ? undefined
    : new Set(options.playlistIds);
  const candidates = new Map<string, SpotifyTrack>();
  const candidateSources = [
    ...(options.includeArtistTracks === false ? [] : analysis.artistTracks),
    ...(options.includeSavedTracks === false ? [] : analysis.savedTracks),
    ...analysis.playlists
      .filter((playlist) => selectedPlaylistIds === undefined || selectedPlaylistIds.has(playlist.id))
      .flatMap((playlist) => playlist.tracks)
  ];

  for (const track of candidateSources) {
    const key = trackKey(track);
    if (track.id && track.uri && !recentKeys.has(key) && !candidates.has(key)) {
      candidates.set(key, track);
    }
  }

  return [...candidates.values()]
    .map((track) => {
      const key = trackKey(track);
      const isTopTrack = topTrackKeys.has(key);
      const matchesTopArtist = track.artists.some((artist) => topArtistIds.has(artist.id));
      const isSaved = savedTrackKeys.has(key);
      const score = (isTopTrack ? -40 : 20) + (matchesTopArtist ? 20 : 0) + (isSaved ? 0 : 10);
      const reason = isTopTrack
        ? "In deinen Top-Tracks - deshalb niedriger eingestuft."
        : matchesTopArtist
          ? "Aus dem Katalog eines deiner Top-Künstler und nicht in deinen Top-Tracks."
          : "Gespeichert, aber nicht in deinen Top-Tracks.";

      return { ...track, score, reason };
    })
    .filter((track) => matchesLocalRequest(track, options.request ?? ""))
    .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));
}
