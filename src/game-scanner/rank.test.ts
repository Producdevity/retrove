import { expect, test } from "vite-plus/test";
import { markDuplicates } from "./duplicates";
import { MissingKind, Status, type Game, type MissingItem } from "./model";
import { planWork } from "./plan";
import { rankGames } from "./rank";

/** Items written as "Framework.name"; a trailing "?" makes one optional. */
function game(name: string, needs: string, changes: Partial<Game> = {}): Game {
  const items = needs.split(" ").filter(Boolean);
  const missing = (optional: boolean): MissingItem[] =>
    items
      .filter((item) => item.endsWith("?") === optional)
      .map((item) => {
        const [framework = "", symbol = ""] = item.replace("?", "").split(".");
        return { kind: MissingKind.Function, name: symbol, framework };
      });
  return {
    path: `/games/${name}.ipa`,
    name,
    status: Status.Scanned,
    architectures: ["armv7"],
    selectorsRead: true,
    engines: [],
    notes: [],
    apis: {
      required: missing(false),
      optional: missing(true),
      uncertain: [],
      unidentified: [],
    },
    ...changes,
  };
}
const paths = (...names: string[]) => names.map((name) => `/games/${name}.ipa`);

// Store completes two games for one item. Maps then completes two for two, and Bluetooth, which
// most games need, only helps once Maps is there.
const GAMES = [
  game("done", "Maps.a?"),
  game("shop", "Store.buy"),
  game("shop2", "Store.buy"),
  game("map", "Maps.a Maps.b"),
  game("map2", "Maps.b"),
  game("radio", "Maps.a Blue.x Blue.y Blue.z"),
  game("locked", "Blue.x Blue.y", { status: Status.Encrypted, selectorsRead: false }),
];

test("counts the games that need each item and framework", () => {
  const ranking = rankGames(GAMES);
  expect(ranking).toMatchObject({ counted: 7, judged: 6, complete: paths("done") });
  expect(ranking.items.map(({ name, games }) => [name, games])).toEqual([
    ["a", 2],
    ["b", 2],
    ["buy", 2],
    ["x", 2],
    ["y", 2],
    ["z", 1],
  ]);
  expect(ranking.optional).toMatchObject([{ name: "a", games: 1 }]);
  expect(ranking.frameworks).toEqual([
    { name: "Maps", games: 3, completes: 2, items: 2 },
    { name: "Blue", games: 2, completes: 0, items: 3 },
    { name: "Store", games: 2, completes: 2, items: 1 },
  ]);
  expect(ranking.near.map(({ path }) => path)).toEqual(
    paths("shop", "shop2", "map2", "map", "radio"),
  );
});

test("orders the work by the games it completes", () => {
  const { frameworkPlan, itemPlan } = rankGames(GAMES);
  expect(frameworkPlan).toEqual([
    { add: ["Store"], cost: 1, completes: paths("shop", "shop2") },
    { add: ["Maps"], cost: 2, completes: paths("map", "map2") },
    { add: ["Blue"], cost: 3, completes: paths("radio") },
  ]);
  expect(itemPlan.map(({ add, completes }) => [add.length, completes])).toEqual([
    [1, paths("shop", "shop2")],
    [2, paths("map", "map2")],
    [3, paths("radio")],
  ]);
});

test("adds frameworks together when no single one completes a game", () => {
  const needs = new Map([
    ["one", new Set(["A", "B"])],
    ["two", new Set(["B", "A"])],
    ["three", new Set(["C", "D", "E"])],
  ]);
  expect(planWork(needs, () => 1)).toEqual([
    { add: ["A", "B"], cost: 2, completes: ["one", "two"] },
    { add: ["C", "D", "E"], cost: 3, completes: ["three"] },
  ]);
});

test("a selector the games attribute to different classes is one item", () => {
  const sends = (name: string, framework: string, owner: string): Game => {
    const item = { kind: MissingKind.Selector, name: "setRegion:", framework, classes: [owner] };
    return game(name, "", {
      apis: { required: [item], optional: [], uncertain: [], unidentified: [] },
    });
  };
  const { items, frameworks } = rankGames([
    sends("a", "Location", "CLRegion"),
    sends("b", "Maps", "MKMapView"),
    sends("c", "Maps", "MKMapView"),
  ]);
  expect(items).toMatchObject([{ name: "setRegion:", framework: "Maps", games: 3 }]);
  expect(frameworks).toEqual([{ name: "Maps", games: 3, completes: 3, items: 1 }]);
});

test("one copy of each game counts: the most readable, then the newest", () => {
  const copy = (name: string, version: string, changes: Partial<Game> = {}) =>
    game(name, "Store.buy", { bundleId: "test.Game", version, ...changes });
  const games = markDuplicates([
    copy("old", "1.9"),
    copy("new", "1.10"),
    copy("newest", "2.0", { status: Status.Encrypted, reason: "Encrypted" }),
    copy("same", "1.10", { bundleId: "TEST.game" }),
    game("nameless", ""),
    game("nameless2", ""),
  ]);
  expect(games.map(({ status }) => status)).toEqual([
    "duplicate",
    "scanned",
    "duplicate",
    "duplicate",
    "scanned",
    "scanned",
  ]);
  expect(games[2]?.reason).toBe(
    "Same bundle id as /games/new.ipa (version 1.10), which is counted instead. Encrypted",
  );
  expect(rankGames(games).items).toMatchObject([{ name: "buy", games: 1 }]);
});
