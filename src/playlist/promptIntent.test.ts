import { describe, expect, it } from "vitest";
import { parsePromptIntent } from "./promptIntent";

const playlists = [
  { id: "all", name: "Roadtrip Mix" },
  { id: "rap", name: "Deutscher Rap" },
  { id: "gym", name: "Gym Workout" }
];

describe("parsePromptIntent", () => {
  it.each([
    ["ein mix aus allen playlists oder so", "all-playlists", ["all", "rap", "gym"]],
    ["mach mir nen mix aus allen meinen playlits", "all-playlists", ["all", "rap", "gym"]],
    ["misch alles zusammen", "all-sources", ["all", "rap", "gym"]],
    ["Mix all of my playlists please", "all-playlists", ["all", "rap", "gym"]],
    ["songs die ich lange nicht gehört hab", "favorites", []],
    ["songs I haven't listened to in a while", "favorites", []],
    ["vergessene Favoriten", "favorites", []],
    ["mix aus allen playlists plus lieblingssongs", "all-playlists", ["all", "rap", "gym"]],
    ["top artists", "top-artists", []],
    ["nur deutsche Rap songs", "matching-playlists", ["rap"]],
    ["nur Deutschrap", "matching-playlists", ["rap"]],
    ["nur rap zeug", "matching-playlists", ["rap"]],
    ["etwas für das gym", "matching-playlists", ["gym"]],
    ["something for the gym", "matching-playlists", ["gym"]]
  ])("understands the everyday prompt %j", (prompt, mode, playlistIds) => {
    const intent = parsePromptIntent(prompt, playlists);

    expect(intent.sources.mode).toBe(mode);
    expect(intent.sources.playlistIds).toEqual(playlistIds);
    expect(intent.status).not.toBe("unrecognized");
  });

  it("applies recognized all-playlist intent and flags an unknown mood", () => {
    const intent = parsePromptIntent("Mix aus allen Playlists für rainy mood", playlists);

    expect(intent.sources.mode).toBe("all-playlists");
    expect(intent.sources.playlistIds).toEqual(["all", "rap", "gym"]);
    expect(intent.status).toBe("partial");
    expect(intent.unrecognized).toContain("rainy");
  });

  it("treats a playlist name as understood when it matches the unknown prompt terms", () => {
    const intent = parsePromptIntent("Roadtrip", playlists);

    expect(intent.sources.playlistIds).toEqual(["all"]);
    expect(intent.status).toBe("understood");
    expect(intent.unrecognized).toEqual([]);
  });

  it("does not claim an unverified genre or mood filter was applied", () => {
    const intent = parsePromptIntent("nur deutsche Rap songs fürs Gym", [
      { id: "pop", name: "Pop Hits" }
    ]);

    expect(intent.status).toBe("partial");
    expect(intent.filters.unavailableGenreOrMood).toBe(true);
    expect(intent.notApplied.join(" ")).toContain("keine verlässlichen Genre-Daten");
  });

  it("recognizes German and English language requests without a curated playlist", () => {
    const german = parsePromptIntent("nur deutsche songs", []);
    const english = parsePromptIntent("only English songs", []);
    const russian = parsePromptIntent("nur russische songs", []);

    expect(german.status).toBe("partial");
    expect(german.filters.language).toBe("de");
    expect(german.sources.mode).toBe("all-sources");
    expect(german.sources.includeSavedTracks).toBe(true);
    expect(german.sources.includeArtistTracks).toBe(true);
    expect(english.filters.language).toBe("en");
    expect(english.sources.mode).toBe("all-sources");
    expect(russian.filters.language).toBe("ru");
    expect(russian.sources.mode).toBe("all-sources");
    expect(russian.sources.includeSavedTracks).toBe(true);
    expect(russian.sources.includeArtistTracks).toBe(true);
  });

  it.each([
    ["nur jazeek lieder", "jazeek"],
    ["only Jazeek songs", "Jazeek"],
    ["alles von Jazeek", "Jazeek"],
    ["songs von Jazeek", "Jazeek"],
    ["only songs by Jazeek", "Jazeek"],
    ["Bruno Mars", "Bruno Mars"]
  ])("parses artist-only request %j and expands its sources", (prompt, artistName) => {
    const intent = parsePromptIntent(prompt, [
      { id: "mixed", name: "Luciano x Reezy x Jazeek x Sosa" },
      { id: "other", name: "Roadtrip" }
    ]);

    expect(intent.filters.artistName).toBe(artistName);
    expect(intent.sources.mode).toBe("all-sources");
    expect(intent.sources.playlistIds).toEqual([]);
    expect(intent.sources.includeSavedTracks).toBe(false);
    expect(intent.sources.includeArtistTracks).toBe(true);
    expect(intent.understood.join(" ")).toContain(`Künstlersuche: ${artistName}`);
  });

  it("prefers a matching playlist name over interpreting it as an artist", () => {
    const intent = parsePromptIntent("Night Drive", [
      { id: "night-drive", name: "Night Drive" }
    ]);

    expect(intent.filters.artistName).toBeUndefined();
    expect(intent.sources.playlistIds).toEqual(["night-drive"]);
  });

  it("fails clearly when no part of the prompt is recognized", () => {
    const intent = parsePromptIntent("space opera for rainy Tuesdays", []);

    expect(intent.status).toBe("unrecognized");
    expect(intent.unrecognized).toEqual(["space", "opera", "rainy", "tuesdays"]);
  });

  it("keeps artist and title queries out of the unrecognized word list", () => {
    const artist = parsePromptIntent("songs by Dua Lipa", []);
    const title = parsePromptIntent("title: Levitating", []);

    expect(artist.filters.artistName).toBe("Dua Lipa");
    expect(artist.unrecognized).toEqual([]);
    expect(title.filters.titleIncludes).toBe("Levitating");
    expect(title.unrecognized).toEqual([]);
  });
});
