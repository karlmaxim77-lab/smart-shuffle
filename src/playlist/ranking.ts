import type { PlaylistAnalysis, SpotifyTrack } from "../spotify/types";
import { genreMatchers, parsePromptIntent, type PromptIntent } from "./promptIntent";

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
  excludeExplicit?: boolean;
  blockedTrackIds?: string[];
  softPreferences?: {
    vibe?: "balanced" | "chill" | "energetic";
    groupPeople?: Array<{ name: string; artists: string[]; genres?: string[]; weight?: number }>;
  };
  hardFilters?: {
    language?: "de" | "en" | "ru";
    genre?: string;
  };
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

function softPreferenceMatches(
  track: SpotifyTrack,
  sources: string[],
  options: RankingOptions,
  topArtistGenres: Map<string, string[]>
): { score: number; tags: string[] } {
  const tags: string[] = [];
  let score = 0;
  const metadata = normalize([
    trackText(track),
    ...sources,
    ...track.artists.flatMap((artist) => [
      ...(artist.genres ?? []),
      ...(topArtistGenres.get(artist.id) ?? [])
    ])
  ].join(" "));
  const vibeTerms = options.softPreferences?.vibe === "chill"
    ? ["chill", "ambient", "lofi", "acoustic", "downtempo", "soft"]
    : options.softPreferences?.vibe === "energetic"
      ? ["dance", "edm", "workout", "gym", "hardcore", "energetic", "upbeat", "techno"]
      : [];
  if (vibeTerms.some((term) => metadata.includes(normalize(term)))) {
    tags.push(options.softPreferences?.vibe === "chill" ? "Vibe: entspannt" : "Vibe: energiegeladen");
    score += 12;
  }

  const people = options.softPreferences?.groupPeople ?? [];
  const configuredPeople = people.filter((person) =>
    person.artists.some((artist) => artist.trim())
      || (person.genres ?? []).some((genre) => genre.trim())
  );
  const totalWeight = configuredPeople.reduce((total, person) =>
    total + Math.max(1, Math.min(5, person.weight ?? 1)), 0);
  let matchedWeight = 0;
  for (const person of configuredPeople) {
    const personArtists = person.artists.map(normalize).filter(Boolean);
    const personGenres = (person.genres ?? []).map(normalize).filter(Boolean);
    const artistMatch = personArtists.some((artist) => track.artists.some((candidate) =>
      normalize(candidate.name).includes(artist)
    ));
    const genreMatch = personGenres.some((genre) => metadata.includes(genre));
    if (artistMatch || genreMatch) {
      tags.push(`Match zu ${person.name.trim() || "Person"}`);
      matchedWeight += Math.max(1, Math.min(5, person.weight ?? 1));
    }
  }
  if (totalWeight > 0) {
    score += 20 * matchedWeight / totalWeight;
  }
  return { score, tags };
}

export function getPromptSources(request: string, analysis: PlaylistAnalysis): PromptSources | null {
  const intent = parsePromptIntent(request, analysis.playlists);
  if (intent.sources.mode === "manual") {
    return null;
  }

  return {
    includeSavedTracks: intent.sources.includeSavedTracks,
    includeArtistTracks: intent.sources.includeArtistTracks,
    playlistIds: intent.sources.playlistIds,
    matchedByPlaylistName: intent.sources.mode === "matching-playlists",
    matchedPlaylistNames: intent.sources.playlistNames
  };
}

export function getLocalRequestHint(request: string, analysis?: PlaylistAnalysis): string {
  const value = request.trim();
  if (!value) {
    return "Kostenloser lokaler Filter, kein externer KI-Dienst.";
  }

  const intent = parsePromptIntent(value, analysis?.playlists ?? []);
  if (intent.status === "unrecognized") {
    return `Nicht verstanden: „${value}“. Es wurden keine Prompt-Filter angewendet.`;
  }
  if (intent.filters.unavailableGenreOrMood
    && (intent.filters.language || intent.filters.genreTerms?.length)) {
    const criteria = [
      intent.filters.language === "de" ? "deutsche Songs" : "",
      intent.filters.language === "en" ? "englische Songs" : "",
      intent.filters.language === "ru" ? "russische Songs" : "",
      ...(intent.filters.genreTerms ?? []).map((genre) =>
        genre.charAt(0).toLocaleUpperCase("de") + genre.slice(1)
      )
    ].filter(Boolean);
    const russianNote = intent.filters.language === "ru"
      ? " Kyrillische Schrift wird als Näherung verwendet; andere kyrillische Sprachen können vorkommen."
      : "";
    return `Näherungsweise gefiltert nach: ${criteria.join(", ")}. Spotify liefert kein exaktes Sprach-Feld und keine verlässlichen Genre-Daten.${russianNote} Zur Suche werden automatisch alle geladenen Playlists, Lieblingssongs, Top-Tracks und Künstler-Vorschläge einbezogen; die Treffer sind Näherungen.`;
  }
  if (intent.status === "partial") {
    const historyNote = intent.notApplied.some((note) => note.includes("längerer Zeitraum"))
      ? " Spotify bietet keinen vollständigen Hörverlauf."
      : "";
    return `Teilweise verstanden: ${intent.understood.join("; ")}. Nicht angewendet: ${intent.notApplied.join("; ")}.${historyNote} Die Vorschau zeigt Treffer aus erkannten Quellen und Filtern.`;
  }
  if (intent.filters.russianOnly) {
    return `Verstanden: ${intent.understood.join("; ")}. Russisch wird nur über kyrillische Schrift angenähert; andere kyrillische Sprachen können dabei sein und lateinische Schreibweisen fehlen.`;
  }
  return `Verstanden: ${intent.understood.join("; ")}.`;
}

function matchesPromptIntent(track: SpotifyTrack, intent: PromptIntent, bestEffort: boolean): boolean {
  if (intent.status === "unrecognized" || (intent.filters.unavailableGenreOrMood && !bestEffort)) {
    return false;
  }
  if (intent.filters.russianOnly && !bestEffort && !/\p{Script=Cyrillic}/u.test(trackText(track))) {
    return false;
  }
  if (intent.filters.artistName) {
    const artist = normalize(intent.filters.artistName);
    if (!track.artists.some((candidate) => normalize(candidate.name).includes(artist))) {
      return false;
    }
  }
  if (intent.filters.titleIncludes
    && !normalize(track.name).includes(normalize(intent.filters.titleIncludes))) {
    return false;
  }
  return true;
}

const languageMarkers: Record<"de" | "en", string[]> = {
  de: ["der", "die", "das", "und", "ich", "du", "dich", "nicht", "liebe", "mein", "meine", "wir", "bist", "sind", "leben", "für", "fur", "mit", "wieder"],
  en: ["the", "and", "you", "your", "love", "baby", "my", "dont", "for", "with", "night", "heart", "me", "we", "is", "are"]
};

function containsMetadataTerm(value: string, term: string): boolean {
  const normalizedValue = normalize(value);
  const normalizedTerm = normalize(term);
  return normalizedValue.split(/\s+/u).some((token) =>
    token === normalizedTerm || (normalizedTerm === "rap" && token.endsWith("rap"))
  );
}

function matchesHardFilters(
  track: SpotifyTrack,
  sources: string[],
  options: RankingOptions,
  topArtistGenres: Map<string, string[]>
): boolean {
  const language = options.hardFilters?.language;
  const genre = options.hardFilters?.genre;
  if (!language && !genre) return true;

  const artistGenres = [
    ...track.artists.flatMap((artist) => artist.genres ?? []),
    ...track.artists.flatMap((artist) => topArtistGenres.get(artist.id) ?? [])
  ].join(" ");
  const text = `${trackText(track)} ${sources.join(" ")}`;
  if (language === "de") {
    const found = containsMetadataTerm(artistGenres, "german")
      || containsMetadataTerm(artistGenres, "deutsch")
      || containsMetadataTerm(text, "deutsch")
      || languageMarkers.de.some((term) => containsMetadataTerm(text, term))
      || /[äöüß]/iu.test(text);
    if (!found) return false;
  } else if (language === "en") {
    const found = containsMetadataTerm(artistGenres, "english")
      || languageMarkers.en.some((term) => containsMetadataTerm(text, term));
    if (!found) return false;
  } else if (language === "ru") {
    const found = containsMetadataTerm(artistGenres, "russian")
      || /\p{Script=Cyrillic}/u.test(text);
    if (!found) return false;
  }

  if (genre) {
    const aliases = genreMatchers.find((matcher) => matcher.name === genre)?.aliases ?? [genre];
    if (!aliases.some((alias) =>
      containsMetadataTerm(artistGenres, alias) || containsMetadataTerm(text, alias)
    )) {
      return false;
    }
  }
  return true;
}

function bestEffortEvidence(
  track: SpotifyTrack,
  sources: string[],
  intent: PromptIntent,
  topArtistGenres: Map<string, string[]>
): number {
  const artistGenres = [
    ...track.artists.flatMap((artist) => artist.genres ?? []),
    ...track.artists.flatMap((artist) => topArtistGenres.get(artist.id) ?? [])
  ];
  const genreMetadata = artistGenres.join(" ");
  const trackMetadata = trackText(track);
  const playlistMetadata = sources
    .filter((source) => source.startsWith("Playlist "))
    .join(" ");
  const searchableText = `${trackMetadata} ${playlistMetadata}`;
  let evidence = 0;

  if (intent.filters.language === "de") {
    const hasLanguageEvidence = artistGenres.some((genre) =>
      containsMetadataTerm(genre, "german") || containsMetadataTerm(genre, "deutsch")
    ) || languageMarkers.de.some((term) => containsMetadataTerm(searchableText, term))
      || /[äöüß]/iu.test(trackMetadata);
    evidence += hasLanguageEvidence ? 1 : 0;
  } else if (intent.filters.language === "en") {
    const hasLanguageEvidence = artistGenres.some((genre) =>
      containsMetadataTerm(genre, "english")
    ) || languageMarkers.en.some((term) => containsMetadataTerm(searchableText, term));
    evidence += hasLanguageEvidence ? 1 : 0;
  } else if (intent.filters.language === "ru") {
    const hasLanguageEvidence = artistGenres.some((genre) =>
      containsMetadataTerm(genre, "russian")
    ) || /\p{Script=Cyrillic}/u.test(searchableText);
    evidence += hasLanguageEvidence ? 1 : 0;
  }

  for (const genre of intent.filters.genreTerms ?? []) {
    const aliases = genreMatchers.find((matcher) => matcher.name === genre)?.aliases ?? [genre];
    const hasGenreEvidence = aliases.some((alias) =>
      containsMetadataTerm(genreMetadata, alias) || containsMetadataTerm(searchableText, alias)
    );
    evidence += hasGenreEvidence ? 1 : 0;
  }

  return evidence;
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
  const promptIntent = parsePromptIntent(options.request ?? "", analysis.playlists);
  const bestEffort = Boolean(promptIntent.filters.unavailableGenreOrMood
    && (promptIntent.filters.language || promptIntent.filters.genreTerms?.length));
  if (promptIntent.status === "unrecognized") {
    return [];
  }
  const topArtistGenres = new Map(
    analysis.topArtists.map((artist) => [artist.id, artist.genres ?? []])
  );

  const usesPromptSources = promptIntent.sources.mode !== "manual";
  const selectedPlaylistIds = usesPromptSources
    ? new Set(promptIntent.sources.playlistIds)
    : options.playlistIds === undefined
      ? undefined
      : new Set(options.playlistIds);
  const candidateSources = [
    ...(usesPromptSources
      ? promptIntent.sources.includeArtistTracks
        ? analysis.artistTracks.map((track) => ({ track, source: "Top-Künstler" }))
        : []
      : options.includeArtistTracks === false
        ? []
        : analysis.artistTracks.map((track) => ({ track, source: "Top-Künstler" }))),
    ...(usesPromptSources
      ? promptIntent.sources.includeSavedTracks
        ? analysis.savedTracks.map((track) => ({ track, source: "Lieblingssongs" }))
        : []
      : options.includeSavedTracks === false
        ? []
        : analysis.savedTracks.map((track) => ({ track, source: "Lieblingssongs" }))),
    ...analysis.playlists
      .filter((playlist) => selectedPlaylistIds === undefined || selectedPlaylistIds.has(playlist.id))
      .flatMap((playlist) => playlist.tracks.map((track) => ({ track, source: `Playlist ${playlist.name}` }))),
    ...(bestEffort || promptIntent.filters.artistName
      ? analysis.topTracks.map((track) => ({ track, source: "Deine Top-Tracks" }))
      : [])
  ];
  const candidates = new Map<string, { track: SpotifyTrack; sources: string[] }>();
  const blockedTrackIds = new Set(options.blockedTrackIds ?? []);

  for (const { track, source } of candidateSources) {
    const key = trackKey(track);
    if (!track.id || !track.uri || recentKeys.has(key) || blockedTrackIds.has(track.id)
      || (options.excludeExplicit && track.explicit === true)) {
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

  const rankedCandidates = [...candidates.values()]
    .map(({ track, sources }) => {
      const key = trackKey(track);
      const isTopTrack = topTrackKeys.has(key);
      const matchesTopArtist = track.artists.some((artist) => topArtistIds.has(artist.id));
      const isSaved = savedTrackKeys.has(key);
      const isNewSuggestion = artistTrackKeys.has(key) && !isTopTrack && !isSaved;
      const softMatch = softPreferenceMatches(track, sources, options, topArtistGenres);
      const familiaritySignal = isTopTrack || isSaved ? -1 : isNewSuggestion ? 1 : 0;
      const noveltyAdjustment = ((noveltyPreference - 50) / 50) * 40 * familiaritySignal;
      const score = (isTopTrack ? -40 : 20) + (matchesTopArtist ? 20 : 0)
        + (isSaved ? 0 : 10) + noveltyAdjustment + softMatch.score;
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
        ...(bestEffort ? ["Näherungsweise gefiltert"] : []),
        ...softMatch.tags,
        ...(options.request?.trim()
          && (promptIntent.filters.russianOnly
            || promptIntent.filters.artistName
            || promptIntent.filters.titleIncludes)
          && matchesPromptIntent(track, promptIntent, bestEffort)
          ? ["Passend zum Prompt"]
          : [])
      ];

      return {
        track: { ...track, score, reason, reasonTags },
        evidence: bestEffort
          ? bestEffortEvidence(track, sources, promptIntent, topArtistGenres)
          : 0,
        sources
      };
    })
    .filter(({ track, sources }) =>
      matchesPromptIntent(track, promptIntent, bestEffort)
      && matchesHardFilters(track, sources, options, topArtistGenres)
    );

  const strongestEvidence = Math.max(0, ...rankedCandidates.map((candidate) => candidate.evidence));
  return rankedCandidates
    .filter((candidate) => !bestEffort || strongestEvidence === 0 || candidate.evidence === strongestEvidence)
    .map((candidate) => candidate.track)
    .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));
}

export function selectPreviewTracks(
  rankedTracks: RankedTrack[],
  count: number,
  removedTrackIds: string[] = [],
  autoFill = true
): RankedTrack[] {
  const removed = new Set(removedTrackIds);
  const available = rankedTracks.filter((track) => !removed.has(track.id));
  if (autoFill) {
    return available.slice(0, Math.max(0, count));
  }
  const initialIds = new Set(rankedTracks.slice(0, Math.max(0, count)).map((track) => track.id));
  return available.filter((track) => initialIds.has(track.id));
}
