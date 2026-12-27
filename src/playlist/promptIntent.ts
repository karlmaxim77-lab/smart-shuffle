import type { SpotifyPlaylist } from "../spotify/types";

export type PromptSourceMode =
  | "manual"
  | "all-playlists"
  | "all-sources"
  | "favorites"
  | "top-artists"
  | "matching-playlists";

export interface PromptIntent {
  sources: {
    mode: PromptSourceMode;
    includeSavedTracks: boolean;
    includeArtistTracks: boolean;
    playlistIds: string[];
    playlistNames: string[];
  };
  filters: {
    russianOnly: boolean;
    language?: "de" | "en" | "ru";
    genreTerms?: string[];
    artistName?: string;
    titleIncludes?: string;
    unavailableGenreOrMood?: boolean;
  };
  understood: string[];
  notApplied: string[];
  unrecognized: string[];
  status: "empty" | "understood" | "partial" | "unrecognized";
}

export interface PromptIntentParser {
  parse(prompt: string, playlists: readonly Pick<SpotifyPlaylist, "id" | "name">[]): PromptIntent;
}

const fillers = new Set([
  "a", "about", "an", "and", "anything", "been", "bit", "can", "das", "dass", "dein", "deine",
  "deinen", "dem", "den", "der", "des", "die", "do", "du", "ein", "eine", "einen",
  "einem", "einer", "es", "etwas", "for", "from", "fur", "furs", "gerne", "hab", "have", "haven", "by",
  "i", "ich", "im", "in", "into", "it", "just", "like", "make", "me", "mein", "meine",
  "meinen", "mir", "mit", "mixer", "nen", "ne", "of", "or", "oder", "on", "please",
  "pls", "so", "some", "something", "stuff", "t", "that", "the", "thing", "things", "to",
  "und", "us", "was", "we", "whatever", "with", "you", "your", "zeug", "mal", "zusammen",
  "together", "named", "called", "playlist", "playlists", "playlisten", "songs", "song",
  "tracks", "track", "lieder", "lied", "music", "musik", "nur", "only", "alle", "allen",
  "all", "alles", "everything", "every", "entire", "mix", "mixe", "misch", "mische",
  "mischen", "mischst", "combine", "combining", "combined", "blend", "shuffle", "aus",
  "gespeicherte", "gespeicherten", "favorite", "favourite", "favorites", "favourites",
  "favorit", "favoriten", "lieblingssong", "lieblingssongs", "lieblingslied",
  "lieblingslieder", "saved", "liked", "top", "artists", "artist", "kunstler",
  "kunstlern", "entdecken", "entdeckung", "recommendations", "recommendation", "new",
  "neue", "neuen", "vergessene", "vergessenen", "forgotten", "long", "lange", "longer",
  "while", "lately", "recently", "not", "no", "nicht", "haven't", "havent", "played", "play",
  "listened", "listening", "heard", "gehort", "gehorte", "gehoert", "gehortet",
  "energiegeladen", "energie", "energetic", "upbeat", "motivation", "motivating",
  "motivierend", "gym", "fitness", "workout", "training", "fur", "das", "den",
  "rap", "hiphop", "hip", "hop", "deutsch", "deutsche", "deutschen", "deutscher",
  "german", "germany", "russisch", "russische", "russischen", "russian", "russia",
  "artist:", "title:", "titel:"
]);

export const genreMatchers = [
  { name: "rap", aliases: ["rap", "hiphop", "hip", "hop"] },
  { name: "pop", aliases: ["pop"] },
  { name: "rock", aliases: ["rock"] },
  { name: "metal", aliases: ["metal"] },
  { name: "jazz", aliases: ["jazz"] },
  { name: "techno", aliases: ["techno", "edm", "electronic"] },
  { name: "indie", aliases: ["indie"] },
  { name: "country", aliases: ["country"] },
  { name: "soul", aliases: ["soul", "rnb"] },
  { name: "classical", aliases: ["classical", "klassik"] }
] as const;

const artistNameStopWords = new Set([
  ...fillers,
  ...genreMatchers.flatMap((genre) => [...genre.aliases]),
  "deutsch", "deutsche", "deutschen", "deutscher", "german", "germany",
  "deutschrap",
  "english", "englisch", "russisch", "russische", "russischen", "russian", "russia"
]);

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("de")
    .replace(/[^\p{L}\p{N}:]+/gu, " ")
    .trim();
}

function stem(value: string): string {
  const normalized = normalize(value).replace(/:$/u, "");
  const shortened = normalized.replace(/(?:ern|ern|en|er|e|es|s)$/u, "");
  return shortened.length >= 3 ? shortened : normalized;
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = previous[0];
    previous[0] = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const above = previous[rightIndex];
      previous[rightIndex] = Math.min(
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + 1,
        diagonal + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return previous[right.length];
}

function matchesAlias(value: string, aliases: readonly string[]): boolean {
  const candidate = stem(value);
  return aliases.some((alias) => {
    const target = stem(alias);
    if (candidate === target) {
      return true;
    }
    const threshold = Math.min(candidate.length, target.length) >= 8 ? 2 : 1;
    return Math.min(candidate.length, target.length) >= 5
      && editDistance(candidate, target) <= threshold;
  });
}

function hasAlias(tokens: readonly string[], aliases: readonly string[]): boolean {
  return tokens.some((token) => matchesAlias(token, aliases));
}

function playlistMatchesTerms(
  playlistName: string,
  terms: readonly string[]
): boolean {
  const nameTokens = normalize(playlistName).split(/\s+/u);
  return terms.every((term) => nameTokens.some((nameToken) =>
    matchesAlias(nameToken, [term])
  ));
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function parseArtistName(
  prompt: string,
  playlists: readonly Pick<SpotifyPlaylist, "id" | "name">[]
): string | undefined {
  const value = prompt.trim().replace(/[.!?]+$/u, "");
  const patterns = [
    /(?:\b(?:songs?|lieder?|tracks?|music|musik)\s+(?:von|by)\s+)([^,:]+)$/iu,
    /(?:\b(?:von|by)\s+)([^,:]+)$/iu,
    /(?:\b(?:artist|künstler)\s*:\s*)([^,:]+)$/iu,
    /^(?:nur|only)\s+(.+?)(?:\s+(?:songs?|lieder?|tracks?|music|musik))?(?:\s+(?:bitte|please))?$/iu
  ];
  const match = patterns.map((pattern) => value.match(pattern)).find(Boolean);
  let candidate = match?.[1]?.trim().replace(/\s+(?:bitte|please)$/iu, "");
  if (!candidate) {
    const tokens = normalize(value).split(/\s+/u).filter(Boolean);
    const isPlaylistName = playlists.some((playlist) => playlistMatchesTerms(playlist.name, tokens));
    if (tokens.length < 2 || tokens.length > 4 || isPlaylistName
      || tokens.some((token) => artistNameStopWords.has(token))) {
      return undefined;
    }
    candidate = value;
  }
  if (!candidate) {
    return undefined;
  }

  const tokens = normalize(candidate).split(/\s+/u).filter(Boolean);
  return tokens.some((token) => !artistNameStopWords.has(token))
    ? candidate
    : undefined;
}

function parseLocalPrompt(
  prompt: string,
  playlists: readonly Pick<SpotifyPlaylist, "id" | "name">[]
): PromptIntent {
  const normalized = normalize(prompt);
  const tokens = normalized.split(/\s+/u).filter(Boolean);
  if (!normalized) {
    return {
      sources: { mode: "manual", includeSavedTracks: false, includeArtistTracks: false, playlistIds: [], playlistNames: [] },
      filters: { russianOnly: false },
      understood: [],
      notApplied: [],
      unrecognized: [],
      status: "empty"
    };
  }

  const hasPlaylist = hasAlias(tokens, ["playlist", "playlists", "playlisten", "playlisten"]);
  const hasAll = hasAlias(tokens, ["all", "alle", "allen", "alles", "everything", "every", "entire", "samtliche"]);
  const hasMix = hasAlias(tokens, ["mix", "misch", "mischen", "combine", "blend", "shuffle"]);
  const hasEverythingWithoutPlaylist = hasMix && hasAll && !hasPlaylist;
  const asksForAllPlaylists = (hasPlaylist && hasAll) || hasEverythingWithoutPlaylist;

  const favoriteRequest = hasAlias(tokens, [
    "favorit", "favorite", "favourite", "liked", "saved", "lieblingssong", "lieblingslied"
  ]);
  const longAbsence = hasAlias(tokens, ["vergessen", "vergessene", "forgotten"])
    || (hasAlias(tokens, ["lange", "long", "while", "lately", "recently"])
      && hasAlias(tokens, ["not", "no", "nicht", "haven", "never"])
      && hasAlias(tokens, ["played", "listened", "heard", "gehort", "gehoert"]));
  const includeSavedTracks = favoriteRequest || longAbsence;
  const includeArtistTracks = hasAlias(tokens, ["kunstler", "entdeckung", "recommendation"])
    || (hasAlias(tokens, ["top"]) && hasAlias(tokens, ["artist"]));
  const compoundGermanRap = hasAlias(tokens, ["deutschrap"]);
  const rapRequest = hasAlias(tokens, ["rap", "hiphop"])
    || (hasAlias(tokens, ["hip"]) && hasAlias(tokens, ["hop"]))
    || compoundGermanRap;
  const germanRequest = hasAlias(tokens, ["deutsch", "german", "germany"]) || compoundGermanRap;
  const englishRequest = hasAlias(tokens, ["english", "englisch"]);
  const detectedGenres = genreMatchers
    .filter((genre) => hasAlias(tokens, genre.aliases))
    .map((genre) => genre.name);
  const genreTerms = unique([
    ...detectedGenres,
    ...(rapRequest ? ["rap"] : [])
  ]);
  const russianRequest = hasAlias(tokens, ["russisch", "russian", "russia"])
    || tokens.some((token) => token.startsWith("русск"));
  const gymRequest = hasAlias(tokens, ["gym", "fitness", "workout", "training"]);
  const energeticRequest = hasAlias(tokens, [
    "energiegeladen", "energie", "energetic", "upbeat", "motivation", "motivating", "motivierend"
  ]);

  const artistName = parseArtistName(prompt, playlists);
  let titleIncludes: string | undefined;
  const titleMatch = prompt.match(/(?:titel|title|track|song)\s*:\s*([^:]+)$/iu);
  if (!artistName && titleMatch) {
    titleIncludes = titleMatch[1].trim();
  }

  const playlistMode = asksForAllPlaylists
    ? hasEverythingWithoutPlaylist ? "all-sources" : "all-playlists"
    : "manual";
  let sources: PromptIntent["sources"] = {
    mode: playlistMode,
    includeSavedTracks: playlistMode === "all-sources" || (asksForAllPlaylists && includeSavedTracks),
    includeArtistTracks: asksForAllPlaylists && includeArtistTracks,
    playlistIds: asksForAllPlaylists ? playlists.map((playlist) => playlist.id) : [],
    playlistNames: []
  };
  const understood: string[] = [];
  const notApplied: string[] = [];

  if (asksForAllPlaylists) {
    understood.push(playlistMode === "all-sources"
      ? "alle Playlists und Lieblingssongs"
      : "alle Playlists");
  }
  if (includeSavedTracks && !asksForAllPlaylists) {
    sources = {
      mode: "favorites",
      includeSavedTracks: true,
      includeArtistTracks: false,
      playlistIds: [],
      playlistNames: []
    };
  } else if (includeSavedTracks) {
    understood.push("gespeicherte Lieblingssongs");
  }
  if (favoriteRequest && !longAbsence) {
    understood.push("gespeicherte Lieblingssongs");
  }
  if (includeArtistTracks) {
    understood.push("Vorschläge deiner Top-Künstler");
    if (sources.mode === "manual") {
      sources = { ...sources, mode: "top-artists", includeArtistTracks: true };
    }
  }

  const hasGenreRequest = germanRequest || englishRequest || russianRequest || genreTerms.length > 0;
  const gymAliases = ["gym", "fitness", "workout", "training"];
  const matchingPlaylists = playlists.filter((playlist) => {
    const nameTokens = normalize(playlist.name).split(/\s+/u);
    if (hasGenreRequest) {
      const hasGenres = genreTerms.every((genre) => {
        const aliases = genreMatchers.find((matcher) => matcher.name === genre)?.aliases ?? [genre];
        return nameTokens.some((token) => aliases.some((alias) => matchesAlias(token, [alias])));
      });
      const hasGerman = !germanRequest || nameTokens.some((token) =>
        matchesAlias(token, ["deutsch", "german", "germany"])
      ) || (compoundGermanRap && nameTokens.some((token) => matchesAlias(token, ["deutschrap"])));
      const hasEnglish = !englishRequest || nameTokens.some((token) =>
        matchesAlias(token, ["english", "england"])
      );
      const hasRussian = !russianRequest || nameTokens.some((token) =>
        matchesAlias(token, ["russisch", "russian", "russia"])
      ) || nameTokens.some((token) => token.startsWith("русск"));
      return hasGenres && hasGerman && hasEnglish && hasRussian;
    }
    return gymRequest && gymAliases.some((alias) =>
      nameTokens.some((token) => matchesAlias(token, [alias]))
    );
  });
  const matchingGymPlaylists = gymRequest
    ? playlists.filter((playlist) => {
      const nameTokens = normalize(playlist.name).split(/\s+/u);
      return gymAliases.some((alias) => nameTokens.some((token) => matchesAlias(token, [alias])));
    })
    : [];

  if (hasGenreRequest) {
    if (matchingPlaylists.length > 0 && !asksForAllPlaylists) {
      sources = {
        mode: "matching-playlists",
        includeSavedTracks,
        includeArtistTracks,
        playlistIds: matchingPlaylists.map((playlist) => playlist.id),
        playlistNames: matchingPlaylists.map((playlist) => playlist.name)
      };
      understood.push(`Quell-Playlist${matchingPlaylists.length === 1 ? "" : "s"}: ${matchingPlaylists.map((playlist) => playlist.name).join(", ")}`);
      notApplied.push("Eine passende Playlist als Quelle garantiert nicht, dass jeder Song das gewünschte Genre oder die Sprache erfüllt");
    } else if (matchingPlaylists.length > 0) {
      understood.push(`passende Playlist-Namen: ${matchingPlaylists.map((playlist) => playlist.name).join(", ")}`);
      notApplied.push("Genre/Sprache wird nicht für jeden Song geprüft; alle angeforderten Playlists bleiben ausgewählt");
    } else {
      const requestedDescription = [
        germanRequest ? "deutschen Songs" : "",
        englishRequest ? "englischen Songs" : "",
        russianRequest ? "russischen Songs" : "",
        ...genreTerms.map((genre) => genreMatchers.find((matcher) => matcher.name === genre)?.name ?? genre)
      ].filter(Boolean);
      understood.push(`Näherungsweise gesucht nach ${requestedDescription.join(" und ")}`);
      understood.push("alle geladenen Playlists, Lieblingssongs, Top-Tracks und Künstler-Vorschläge werden als Suchpool einbezogen");
      notApplied.push("Spotify liefert kein exaktes Sprach-Feld und keine verlässlichen Genre-Daten; Treffer sind nur Näherungen");
      sources = {
        mode: "all-sources",
        includeSavedTracks: true,
        includeArtistTracks: true,
        playlistIds: playlists.map((playlist) => playlist.id),
        playlistNames: []
      };
    }
  }

  if (gymRequest) {
    if (matchingGymPlaylists.length > 0 && !hasGenreRequest && !asksForAllPlaylists) {
      sources = { mode: "matching-playlists", includeSavedTracks, includeArtistTracks, playlistIds: matchingGymPlaylists.map((playlist) => playlist.id), playlistNames: matchingGymPlaylists.map((playlist) => playlist.name) };
      understood.push(`Gym-/Workout-Playlist: ${matchingGymPlaylists.map((playlist) => playlist.name).join(", ")}`);
      notApplied.push("Der Playlist-Name bestätigt nicht die Energie jedes einzelnen Songs");
    } else if (matchingGymPlaylists.length > 0) {
      understood.push(`Gym-/Workout-Playlist-Namen: ${matchingGymPlaylists.map((playlist) => playlist.name).join(", ")}`);
      notApplied.push("Energie/Stimmung der einzelnen Songs wird nicht geprüft");
    } else {
      understood.push("Wunsch nach Musik fürs Gym");
      notApplied.push("Energie/Stimmung ist nicht aus Spotify-Metadaten erkennbar und es wurde keine Gym-/Workout-Playlist gefunden");
    }
  }
  if (energeticRequest && !gymRequest) {
    understood.push("Wunsch nach energiegeladener Musik");
    notApplied.push("Energie/Stimmung ist nicht aus Spotify-Metadaten erkennbar");
  }
  const unavailableGenreOrMood = (hasGenreRequest && matchingPlaylists.length === 0)
    || (gymRequest && matchingGymPlaylists.length === 0)
    || (energeticRequest && !gymRequest);

  if (russianRequest) {
    understood.push("russische Musik");
    notApplied.push("Russisch wird nur über kyrillische Schrift angenähert");
  }
  if (longAbsence && !asksForAllPlaylists) {
    understood.push("gespeicherte Songs außerhalb der zuletzt gehörten Liste");
    notApplied.push("ein längerer Zeitraum ohne Wiedergabe lässt sich mit der begrenzten Spotify-Hörhistorie nicht belegen");
  } else if (longAbsence) {
    understood.push("Lieblingssongs, die nicht zuletzt gehört wurden");
    notApplied.push("ein längerer Zeitraum ohne Wiedergabe lässt sich mit der begrenzten Spotify-Hörhistorie nicht belegen");
  }
  if (artistName) {
    understood.push(`Künstlersuche: ${artistName}`);
    sources = {
      mode: "all-sources",
      includeSavedTracks: false,
      includeArtistTracks: true,
      playlistIds: [],
      playlistNames: []
    };
  }
  if (titleIncludes) {
    understood.push(`Titel enthält: ${titleIncludes}`);
  }

  const knownAliases = [
    "playlist", "playlists", "playlisten", "all", "alle", "allen", "alles", "everything",
    "every", "entire", "samtliche", "mix", "misch", "mischen", "combine", "blend",
    "shuffle", "favorit", "favorite", "favourite", "liked", "saved", "lieblingssong",
    "lieblingslied", "vergessen", "vergessene", "forgotten", "lange", "long", "while",
    "lately", "recently", "not", "nicht", "haven", "never", "played", "listened",
    "heard", "gehort", "gehoert", "top", "artist", "artists", "kunstler", "entdeckung",
    "recommendation", "rap", "hiphop", "deutsch", "german", "germany", "english", "englisch", "russisch",
    "russian", "russia", "gym", "fitness", "workout", "training", "energiegeladen",
    "energie", "energetic", "upbeat", "motivation", "motivating", "motivierend",
    ...genreMatchers.flatMap((genre) => [...genre.aliases]),
    "artist:", "title:", "titel:"
  ];
  const queryTokens = new Set([
    ...(artistName ? normalize(artistName).split(/\s+/u) : []),
    ...(titleIncludes ? normalize(titleIncludes).split(/\s+/u) : [])
  ]);
  const unknownTokens = unique(tokens.filter((token) =>
    !fillers.has(stem(token))
    && !fillers.has(token)
    && !queryTokens.has(token)
    && !token.startsWith("русск")
    && !hasAlias([token], knownAliases)
  ));
  let unrecognizedTokens = unknownTokens;

  if (unknownTokens.length > 0) {
    const namedMatches = playlists.filter((playlist) =>
      playlistMatchesTerms(playlist.name, unknownTokens)
    );
    if (namedMatches.length > 0 && sources.mode === "manual") {
      sources = {
        mode: "matching-playlists",
        includeSavedTracks,
        includeArtistTracks,
        playlistIds: namedMatches.map((playlist) => playlist.id),
        playlistNames: namedMatches.map((playlist) => playlist.name)
      };
      understood.push(`Playlist: ${namedMatches.map((playlist) => playlist.name).join(", ")}`);
      unrecognizedTokens = [];
    } else {
      notApplied.push(`Nicht erkannte Wörter: ${unknownTokens.map((token) => `„${token}“`).join(", ")}`);
    }
  }

  const uniqueUnderstood = unique(understood);
  const uniqueNotApplied = unique(notApplied);
  const status = uniqueUnderstood.length === 0
    ? "unrecognized"
    : uniqueNotApplied.length > 0
      ? "partial"
      : "understood";

  return {
    sources,
    filters: {
      russianOnly: russianRequest,
      ...(germanRequest ? { language: "de" as const } : {}),
      ...(englishRequest ? { language: "en" as const } : {}),
      ...(russianRequest ? { language: "ru" as const } : {}),
      ...(genreTerms.length > 0 ? { genreTerms } : {}),
      ...(unavailableGenreOrMood ? { unavailableGenreOrMood: true } : {}),
      ...(artistName ? { artistName } : {}),
      ...(titleIncludes ? { titleIncludes } : {})
    },
    understood: uniqueUnderstood,
    notApplied: uniqueNotApplied,
    unrecognized: unrecognizedTokens,
    status
  };
}

export const promptIntentParser: PromptIntentParser = {
  parse: parseLocalPrompt
};

export function parsePromptIntent(
  prompt: string,
  playlists: readonly Pick<SpotifyPlaylist, "id" | "name">[]
): PromptIntent {
  return promptIntentParser.parse(prompt, playlists);
}
