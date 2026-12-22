import { counted, Status, type Game, type MissingItem } from "./model";
import { planWork, type PlanStep } from "./plan";

/** At most this many missing items makes a game close to complete. */
export const FEW_ITEMS = 5;

export interface RankedItem extends MissingItem {
  readonly id: string;
  readonly games: number;
}
export interface RankedFramework {
  readonly name: string;
  readonly games: number;
  /** Fully read games that need nothing else. */
  readonly completes: number;
  /** Distinct missing items the games need from it. */
  readonly items: number;
}
export interface RankedName {
  readonly name: string;
  readonly games: number;
  readonly classes?: readonly string[];
}
export interface NearGame {
  readonly path: string;
  readonly items: readonly string[];
  readonly frameworks: readonly string[];
}
export interface Ranking {
  /** Games whose missing APIs are counted. */
  readonly counted: number;
  /** Counted games read in full; only these can be called complete. */
  readonly judged: number;
  readonly complete: readonly string[];
  readonly near: readonly NearGame[];
  readonly items: readonly RankedItem[];
  readonly optional: readonly RankedItem[];
  readonly frameworks: readonly RankedFramework[];
  /** Not counted as missing: a game may never use the class that lacks the selector. */
  readonly uncertain: readonly RankedName[];
  readonly unidentified: readonly RankedName[];
  readonly frameworkPlan: readonly PlanStep[];
  readonly itemPlan: readonly PlanStep[];
}

/** One selector is one piece of work, whichever class each game probably sends it to. */
export function itemId({ kind, name }: MissingItem): string {
  return `${kind} ${name}`;
}
function byGames<Row extends { readonly games: number; readonly name: string }>(
  left: Row,
  right: Row,
): number {
  return right.games - left.games || (left.name < right.name ? -1 : 1);
}

/** Counts games per item. The framework most games point to stands for the item. */
function rankItems(lists: readonly (readonly MissingItem[])[]): RankedItem[] {
  const found = new Map<
    string,
    { games: number; readonly views: Map<string, [MissingItem, number]> }
  >();
  for (const item of lists.flat()) {
    const id = itemId(item),
      entry = found.get(id) ?? { games: 0, views: new Map<string, [MissingItem, number]>() },
      view = `${item.framework} ${item.classes?.[0] ?? ""}`;
    found.set(id, entry);
    entry.games++;
    entry.views.set(view, [item, (entry.views.get(view)?.[1] ?? 0) + 1]);
  }
  return [...found]
    .flatMap(([id, { games, views }]) => {
      const [first] = [...views].sort(
        ([left, [, leftGames]], [right, [, rightGames]]) =>
          rightGames - leftGames || (left < right ? -1 : 1),
      );
      return first ? [{ ...first[1][0], id, games }] : [];
    })
    .sort(byGames);
}
function rankNames(
  lists: readonly (readonly { readonly name: string; readonly classes?: readonly string[] }[])[],
): RankedName[] {
  const found = new Map<string, { games: number; readonly classes: Set<string> }>();
  for (const { name, classes } of lists.flat()) {
    const entry = found.get(name) ?? { games: 0, classes: new Set<string>() };
    found.set(name, entry);
    entry.games++;
    for (const each of classes ?? []) entry.classes.add(each);
  }
  return [...found]
    .map(([name, { games, classes }]) => ({
      name,
      games,
      ...(classes.size ? { classes: [...classes].sort() } : {}),
    }))
    .sort(byGames);
}

function rankFrameworks(
  items: readonly RankedItem[],
  needs: ReadonlyMap<string, ReadonlySet<string>>,
  judged: ReadonlySet<string>,
): RankedFramework[] {
  const sizes = new Map<string, number>();
  for (const { framework } of items) sizes.set(framework, (sizes.get(framework) ?? 0) + 1);
  return [...sizes]
    .map(([name, size]) => {
      const users = [...needs].filter(([, frameworks]) => frameworks.has(name));
      return {
        name,
        games: users.length,
        completes: users.filter(([path, { size: count }]) => count === 1 && judged.has(path))
          .length,
        items: size,
      };
    })
    .sort(byGames);
}

/** Ranks what the games lack. Only required APIs count towards completion. */
export function rankGames(scanned: readonly Game[]): Ranking {
  const games = scanned.filter(counted),
    judged = new Set(
      games.filter(({ status }) => status === Status.Scanned).map(({ path }) => path),
    );
  const items = rankItems(games.map(({ apis }) => apis.required)),
    frameworkOf = new Map(items.map(({ id, framework }) => [id, framework]));
  const itemNeeds = new Map(
      games.map(({ path, apis }) => [path, new Set(apis.required.map(itemId))]),
    ),
    frameworkNeeds = new Map(
      [...itemNeeds].map(([path, ids]) => [
        path,
        new Set([...ids].flatMap((id) => frameworkOf.get(id) ?? [])),
      ]),
    );
  const frameworks = rankFrameworks(items, frameworkNeeds, judged),
    sizes = new Map(frameworks.map(({ name, items: size }) => [name, size]));
  const ofJudged = <Value>(needs: ReadonlyMap<string, Value>) =>
    new Map([...needs].filter(([path]) => judged.has(path)));
  const open = [...ofJudged(itemNeeds)].map(([path, ids]) => ({
    path,
    items: [...ids],
    frameworks: [...(frameworkNeeds.get(path) ?? [])].sort(),
  }));
  return {
    counted: games.length,
    judged: judged.size,
    complete: open.filter((game) => !game.items.length).map(({ path }) => path),
    near: open
      .filter(
        (game) =>
          game.items.length > 0 && (game.items.length <= FEW_ITEMS || game.frameworks.length === 1),
      )
      .sort((left, right) => left.items.length - right.items.length),
    items,
    optional: rankItems(games.map(({ apis }) => apis.optional)),
    frameworks,
    uncertain: rankNames(games.map(({ apis }) => apis.uncertain)),
    unidentified: rankNames(games.map(({ apis }) => apis.unidentified.map((name) => ({ name })))),
    frameworkPlan: planWork(ofJudged(frameworkNeeds), (name) => sizes.get(name) ?? 0),
    itemPlan: planWork(ofJudged(itemNeeds), () => 1),
  };
}
