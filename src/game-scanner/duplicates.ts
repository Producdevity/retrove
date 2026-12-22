import { compareVersions, Status, type Game } from "./model";

/** The copy worth counting comes first. */
const PREFERENCE: readonly Status[] = [
  Status.Scanned,
  Status.Partial,
  Status.Encrypted,
  Status.Armv6Only,
  Status.No32BitArm,
  Status.Unreadable,
];
function better(left: Game, right: Game): number {
  return (
    PREFERENCE.indexOf(left.status) - PREFERENCE.indexOf(right.status) ||
    compareVersions(right.version ?? "", left.version ?? "") ||
    (left.path < right.path ? -1 : 1)
  );
}

/** Keeps one copy of each bundle id, the most readable then the newest, and marks the others. */
export function markDuplicates(games: readonly Game[]): Game[] {
  const best = new Map<string, Game>();
  const key = ({ bundleId }: Game) => bundleId?.toLowerCase();
  for (const game of games) {
    const id = key(game);
    if (id === undefined) continue;
    const known = best.get(id);
    if (!known || better(game, known) < 0) best.set(id, game);
  }
  return games.map((game) => {
    const id = key(game),
      kept = id === undefined ? game : (best.get(id) ?? game);
    if (kept === game) return game;
    const was = game.reason === undefined ? "" : `. ${game.reason}`;
    const version = kept.version === undefined ? "" : ` (version ${kept.version})`;
    return {
      ...game,
      status: Status.Duplicate,
      reason: `Same bundle id as ${kept.path}${version}, which is counted instead${was}`,
    };
  });
}
