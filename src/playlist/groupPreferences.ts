export interface GroupMember {
  id: string;
  name: string;
  weight: number;
  artists: string[];
  genres: string[];
}

export const DEFAULT_GROUP_MEMBERS: GroupMember[] = [
  { id: "person-a", name: "Person A", weight: 1, artists: [], genres: [] },
  { id: "person-b", name: "Person B", weight: 1, artists: [], genres: [] }
];

const STORAGE_KEY = "smart-shuffle:group-members:v1";

export function createDefaultGroupMembers(): GroupMember[] {
  return DEFAULT_GROUP_MEMBERS.map((member) => ({ ...member, artists: [], genres: [] }));
}

export function readGroupMembers(): GroupMember[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultGroupMembers();
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return createDefaultGroupMembers();
    const members = value.flatMap((item): GroupMember[] => {
      if (typeof item !== "object" || item === null) return [];
      const candidate = item as Record<string, unknown>;
      if (typeof candidate.id !== "string" || typeof candidate.name !== "string") return [];
      return [{
        id: candidate.id,
        name: candidate.name,
        weight: typeof candidate.weight === "number" && Number.isFinite(candidate.weight)
          ? Math.min(5, Math.max(1, candidate.weight))
          : 1,
        artists: Array.isArray(candidate.artists)
          ? candidate.artists.filter((entry): entry is string => typeof entry === "string")
          : [],
        genres: Array.isArray(candidate.genres)
          ? candidate.genres.filter((entry): entry is string => typeof entry === "string")
          : []
      }];
    });
    return members.length > 0 ? members : createDefaultGroupMembers();
  } catch {
    return createDefaultGroupMembers();
  }
}

export function saveGroupMembers(members: GroupMember[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(members));
  } catch {
    // Group preferences remain available for the current session if storage is unavailable.
  }
}
