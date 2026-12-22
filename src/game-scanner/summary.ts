import { basename } from "node:path";
import { EngineKind, Certainty } from "./engine-rules";
import { code, listed, plain, section, table } from "./markdown";
import { Status, type Game } from "./model";
import type { PlanStep } from "./plan";
import { FEW_ITEMS, type RankedItem, type RankedName, type Ranking } from "./rank";

const Limit = { Names: 5, Games: 30, Steps: 15, Items: 40, Extra: 15 } as const;
const MEANING =
  "**Complete** means Retrove has every API the game's code refers to. It does not mean the game runs: an API can be present and wrong, and a game can work without APIs it never reaches.";
const PLAN_NOTE =
  "Each step finishes at least one game and is chosen for the most games completed per missing item, counting every item as equal work. The order is greedy, so it is good but not proven best.";
const UNCERTAIN_NOTE =
  "Selectors do not name their class. These exist in Retrove, but not on every class the games may send them to. Not counted as missing.";
const UNIDENTIFIED_NOTE =
  "No public iOS 7.1 class declares these and Retrove has none: private API, newer API or calls between a game's own parts. Not counted as missing.";
const STATUS_LABELS: Readonly<Record<Status, string>> = {
  [Status.Scanned]: "Scanned in full",
  [Status.Partial]: "Scanned in part",
  [Status.Encrypted]: "Still encrypted (selectors unknown)",
  [Status.Armv6Only]: "ARMv6 only (not counted)",
  [Status.No32BitArm]: "No 32-bit ARM code (not counted)",
  [Status.Unreadable]: "Unreadable (not counted)",
  [Status.Duplicate]: "Duplicate (not counted)",
};

function owner({ framework, classes }: RankedItem): string {
  const [first, ...others] = classes ?? [];
  if (first === undefined) return plain(framework);
  const more = others.length ? ` or ${others.length} other${others.length > 1 ? "s" : ""}` : "";
  return `${plain(framework)}, ${plain(first)}${more}`;
}
function itemTable(items: readonly RankedItem[], limit: number): string[] {
  return table(
    ["Games", "Kind", "API", "Belongs to"],
    items.slice(0, limit).map((item) => [item.games, item.kind, code(item.name), owner(item)]),
  );
}
function nameTable(names: readonly RankedName[]): string[] {
  return table(
    ["Games", "Selector", "Classes without it"],
    names
      .slice(0, Limit.Extra)
      .map(({ name, games, classes }) => [
        games,
        code(name),
        classes ? listed(classes.map(plain), Limit.Names) : "",
      ]),
  );
}
function planTable(
  steps: readonly PlanStep[],
  start: number,
  describe: (unit: string) => string,
  shown: number,
  gameName: (path: string) => string,
): string[] {
  let complete = start;
  return table(
    ["Step", "Add", "Items", "Games completed", "Complete in total"],
    steps.slice(0, Limit.Steps).map(({ add, cost, completes }, index) => {
      complete += completes.length;
      return [
        index + 1,
        listed(add.map(describe), shown),
        cost,
        `${completes.length}: ${listed(completes.map(gameName), Limit.Names)}`,
        complete,
      ];
    }),
  );
}

function engineRows(games: readonly Game[]): (readonly [string, number, number])[] {
  const counts = new Map<string, { certain: number; likely: number }>();
  for (const { status, engines } of games) {
    if (status === Status.Duplicate) continue;
    for (const { name, kind, certainty } of engines) {
      const key = kind === EngineKind.Library ? `${name} (library)` : name,
        count = counts.get(key) ?? { certain: 0, likely: 0 };
      counts.set(key, count);
      if (certainty === Certainty.Certain) count.certain++;
      else count.likely++;
    }
  }
  const total = ({ certain, likely }: { certain: number; likely: number }) => certain + likely;
  return [...counts]
    .sort(([, left], [, right]) => total(right) - total(left))
    .map(([name, { certain, likely }]) => [name, certain, likely]);
}
function problems(games: readonly Game[]): string[] {
  return games
    .filter(({ status, notes }) => status !== Status.Scanned || notes.length)
    .map(({ path, status, reason, notes }) => {
      const text = [...(reason === undefined ? [] : [reason]), ...notes].join(". ");
      return `- ${plain(basename(path))} (${status}): ${plain(text)}`;
    });
}

interface Names {
  readonly game: (path: string) => string;
  readonly item: (id: string) => string;
}

function progressSections({ complete, near }: Ranking, names: Names): string[] {
  const rows = near
    .slice(0, Limit.Games)
    .map(({ path, items, frameworks }) => [
      names.game(path),
      items.length,
      frameworks.map(plain).join(", "),
      listed(items.map(names.item), Limit.Names),
    ]);
  return [
    ...section("Complete games", "", complete.length, [
      listed(complete.map(names.game), Limit.Games),
    ]),
    ...section(
      "Nearly complete",
      `One framework or at most ${FEW_ITEMS} items short.`,
      near.length,
      table(["Game", "Items", "Frameworks", "Missing"], rows),
    ),
  ];
}
function planSections(ranking: Ranking, names: Names): string[] {
  const { frameworkPlan, itemPlan } = ranking,
    start = ranking.complete.length;
  return [
    ...section(
      "What to add next, by framework",
      `${PLAN_NOTE} A step adds every missing item the games need from those frameworks.`,
      frameworkPlan.length,
      planTable(frameworkPlan, start, plain, Number.POSITIVE_INFINITY, names.game),
    ),
    ...section(
      "What to add next, by item",
      "The same, but a step adds only the items its games need.",
      itemPlan.length,
      planTable(itemPlan, start, names.item, Limit.Names, names.game),
    ),
  ];
}
function missingSections({ frameworks, items, optional }: Ranking): string[] {
  return [
    ...section(
      "Frameworks",
      "**Games** includes encrypted and partly scanned games. **Completes** counts fully scanned games that need nothing else; the work order above uses only those.",
      frameworks.length,
      table(
        ["Framework or library", "Games", "Completes", "Missing items"],
        frameworks.map((each) => [plain(each.name), each.games, each.completes, each.items]),
      ),
    ),
    ...section(
      "Missing items",
      "Required by the game. The class of a selector is the likeliest one, not a certainty.",
      items.length,
      itemTable(items, Limit.Items),
    ),
    ...section(
      "Missing optional items",
      "Weakly linked, so games check for them. They do not count against completion.",
      optional.length,
      itemTable(optional, Limit.Extra),
    ),
  ];
}
function uncountedSections({ uncertain, unidentified }: Ranking): string[] {
  const names = unidentified.slice(0, Limit.Extra).map(({ name, games }) => [games, code(name)]);
  return [
    ...section(
      "Possibly missing selectors",
      UNCERTAIN_NOTE,
      uncertain.length,
      nameTable(uncertain),
    ),
    ...section(
      "Unidentified selectors",
      UNIDENTIFIED_NOTE,
      unidentified.length,
      table(["Games", "Selector"], names),
    ),
  ];
}
function fileSections(games: readonly Game[]): string[] {
  const engines = engineRows(games),
    issues = problems(games);
  return [
    ...section(
      "Engines and libraries",
      "Games with no recognised engine are not listed; that does not mean they use none.",
      engines.length,
      table(["Name", "Certain", "Likely"], engines),
    ),
    ...section("Files with limits or problems", "", issues.length, issues),
  ];
}

/** The scan as Markdown. The JSON report has everything this leaves out. */
export function summary(games: readonly Game[], ranking: Ranking): string {
  const gameNames = new Map(games.map(({ path, name }) => [path, name])),
    itemNames = new Map(ranking.items.map(({ id, name }) => [id, code(name)]));
  const names: Names = {
    game: (path) => plain(gameNames.get(path) ?? path),
    item: (id) => itemNames.get(id) ?? code(id),
  };
  const statuses = Object.values(Status)
    .map((status) => ({ status, count: games.filter((game) => game.status === status).length }))
    .filter(({ count }) => count);
  const lines = [
    "# Missing iOS APIs across games",
    "",
    `${ranking.counted} games counted in ${games.length} files. ${ranking.complete.length} of the ${ranking.judged} games scanned in full are complete.`,
    "",
    MEANING,
    "",
    ...table(
      ["Scan result", "Files"],
      statuses.map((each) => [STATUS_LABELS[each.status], each.count]),
    ),
    ...progressSections(ranking, names),
    ...planSections(ranking, names),
    ...missingSections(ranking),
    ...uncountedSections(ranking),
    ...fileSections(games),
  ];
  return `${lines.join("\n")}\n`;
}
