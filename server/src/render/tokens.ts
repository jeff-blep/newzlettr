import type { CardInfo } from "../../../shared/types.js";

export type CardId =
  | "HOST_PICK"
  | "SERVER_TOTALS"
  | "MOST_WATCHED_MOVIES"
  | "MOST_WATCHED_SHOWS"
  | "POPULAR_MOVIES"
  | "POPULAR_SHOWS"
  | "POPULAR_PLATFORMS"
  | "RECENT_MOVIES"
  | "RECENT_EPISODES"
  | "INDIVIDUAL_STATS";

/** Canonical tokens shown in the editor, in menu order. */
export const CARDS: (CardInfo & { id: CardId })[] = [
  { id: "HOST_PICK", token: "CARD_HOST_PICK", label: "Host's Pick", description: "Your featured title and note", title: "Host's Pick", defaultCaption: "Your Plex Media Server host's recommendation" },
  { id: "SERVER_TOTALS", token: "CARD_SERVER_TOTALS", label: "Server Totals", description: "Library size and what was streamed", title: "Server Totals", defaultCaption: "Important Plex Media Server information and metrics" },
  { id: "RECENT_MOVIES", token: "CARD_RECENT_MOVIES", label: "New Movies", description: "Movies added in the window", title: "New Movies", defaultCaption: "New movies added" },
  { id: "RECENT_EPISODES", token: "CARD_RECENT_EPISODES", label: "New Episodes", description: "TV added in the window, by show", title: "New Episodes", defaultCaption: "New TV show episodes added" },
  { id: "MOST_WATCHED_MOVIES", token: "CARD_MOST_WATCHED_MOVIES", label: "Most Watched Movies", description: "Ranked by plays", title: "Most Watched Movies", defaultCaption: "The most viewed movies" },
  { id: "MOST_WATCHED_SHOWS", token: "CARD_MOST_WATCHED_SHOWS", label: "Most Watched TV Shows", description: "Ranked by plays", title: "Most Watched TV Shows", defaultCaption: "The most viewed TV shows" },
  { id: "POPULAR_MOVIES", token: "CARD_POPULAR_MOVIES", label: "Popular Movies", description: "Ranked by number of viewers", title: "Popular Movies", defaultCaption: "Movies with the most viewers" },
  { id: "POPULAR_SHOWS", token: "CARD_POPULAR_SHOWS", label: "Popular TV Shows", description: "Ranked by number of viewers", title: "Popular TV Shows", defaultCaption: "Shows with the most viewers" },
  { id: "POPULAR_PLATFORMS", token: "CARD_POPULAR_PLATFORMS", label: "Popular Platforms", description: "Devices people watched on", title: "Popular Platforms", defaultCaption: "The most used Plex viewing platform" },
  { id: "INDIVIDUAL_STATS", token: "CARD_INDIVIDUAL_STATS", label: "Individual Stats", description: "Each person's own viewing (Personal newsletters only)", title: "Individual Stats", defaultCaption: "Your personal viewing stats" },
];

/** v1 token names keep working so imported templates render unchanged. */
const ALIASES: Record<string, CardId> = {
  CARD_OWNER_RECOMMENDATION: "HOST_PICK",
  CARD_HOST_RECOMMENDATION: "HOST_PICK",
  HOST_RECOMMENDATION: "HOST_PICK",
  HOSTS_RECOMMENDATION: "HOST_PICK",
  CARD_STREAMING_DATA: "SERVER_TOTALS",
  SERVER_TOTALS: "SERVER_TOTALS",
  LIBRARY_TOTALS: "SERVER_TOTALS",
  CARD_MOST_WATCHED_EPISODES: "MOST_WATCHED_SHOWS",
  CARD_RECENT_SHOWS: "RECENT_EPISODES",
};

export function cardForToken(token: string): CardId | null {
  const t = token.toUpperCase();
  const direct = CARDS.find((c) => c.token === t);
  return direct?.id ?? ALIASES[t] ?? null;
}

/** Matches {{TOKEN}} anywhere. */
export const TOKEN_RE = /\{\{\s*([A-Z_]+)\s*\}\}/g;

export function tokensIn(html: string): CardId[] {
  const out = new Set<CardId>();
  for (const m of html.matchAll(TOKEN_RE)) {
    const id = cardForToken(m[1]!);
    if (id) out.add(id);
  }
  return [...out];
}
