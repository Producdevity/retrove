import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { pointerResult } from "../objc/runtime-types";
import type { ServiceHost } from "../services/host";
import { ItemKey } from "./player-symbols";

const QUERY = "MPMediaQuery";
const PREDICATE = "MPMediaPredicate";
const PROPERTY_PREDICATE = "MPMediaPropertyPredicate";
const SECTION = "MPMediaQuerySection";
/** MPMediaPredicateComparisonEqualTo. */
const COMPARISON_EQUAL = 0;
const Type = { Music: 1, Podcast: 2, AudioBook: 4 } as const;
const Grouping = { Title: 0, Album: 1, Artist: 2, AlbumArtist: 3, Composer: 4, Genre: 5 } as const;
const GROUPING_PLAYLIST = 6;
const GROUPING_PODCAST = 7;

/** The convenience queries: the grouping each uses and the property it filters, with its value. */
const QUERIES: readonly (readonly [string, number, string, number])[] = [
  ["songsQuery", Grouping.Title, ItemKey.MediaType, Type.Music],
  ["albumsQuery", Grouping.Album, ItemKey.MediaType, Type.Music],
  ["artistsQuery", Grouping.Artist, ItemKey.MediaType, Type.Music],
  ["compilationsQuery", Grouping.Album, ItemKey.IsCompilation, 1],
  ["composersQuery", Grouping.Composer, ItemKey.MediaType, Type.Music],
  ["genresQuery", Grouping.Genre, ItemKey.MediaType, Type.Music],
  ["playlistsQuery", GROUPING_PLAYLIST, "", 0],
  ["podcastsQuery", GROUPING_PODCAST, ItemKey.MediaType, Type.Podcast],
  ["audiobooksQuery", Grouping.Title, ItemKey.MediaType, Type.AudioBook],
];

/** Media queries: they keep their predicates and grouping and match nothing. */
export function installMediaQueries(host: ServiceHost): void {
  host.hostClass(PREDICATE, "NSObject");
  host.hostClass(PROPERTY_PREDICATE, PREDICATE);
  const predicates = installInstanceValues(host, PROPERTY_PREDICATE, {
    objects: ["value", "property"],
    words: { comparisonType: COMPARISON_EQUAL },
  });
  const makePredicate = async (
    klass: number,
    value: number,
    property: number,
    comparison: number,
  ) => {
    const predicate = host.alloc(klass);
    await predicates.hold(predicate, "value", value);
    await predicates.hold(predicate, "property", property);
    predicates.set(predicate, "comparisonType", comparison);
    return host.autorelease(predicate);
  };
  host.method(PROPERTY_PREDICATE, true, "predicateWithValue:forProperty:", (self, args) =>
    makePredicate(self, args(Argument.First), args(Argument.Second), COMPARISON_EQUAL),
  );
  host.method(
    PROPERTY_PREDICATE,
    true,
    "predicateWithValue:forProperty:comparisonType:",
    (self, args) =>
      makePredicate(self, args(Argument.First), args(Argument.Second), args(Argument.Third)),
  );
  installQuery(host, makePredicate);
  host.hostClass(SECTION, "NSObject");
  for (const name of ["title", "range"]) host.method(SECTION, false, name, () => 0);
}

type MakePredicate = (
  klass: number,
  value: number,
  property: number,
  comparison: number,
) => Promise<number>;

/** The filter predicates each query holds. */
class Filters {
  private readonly byQuery = new Map<number, number[]>();
  constructor(private readonly host: ServiceHost) {}
  list(query: number): number[] {
    let predicates = this.byQuery.get(query);
    if (!predicates) this.byQuery.set(query, (predicates = []));
    return predicates;
  }
  async replace(query: number, predicates: readonly number[]): Promise<void> {
    const old = this.list(query);
    this.byQuery.set(
      query,
      predicates.map((predicate) => this.host.retain(predicate)),
    );
    for (const predicate of old) await this.host.release(predicate);
  }
  add(query: number, predicate: number): void {
    if (!this.list(query).includes(predicate)) this.list(query).push(this.host.retain(predicate));
  }
  async remove(query: number, predicate: number): Promise<void> {
    const kept = this.list(query).filter((other) => other !== predicate);
    if (kept.length === this.list(query).length) return;
    this.byQuery.set(query, kept);
    await this.host.release(predicate);
  }
  async clear(query: number): Promise<void> {
    await this.replace(query, []);
    this.byQuery.delete(query);
  }
}

async function members(host: ServiceHost, set: number): Promise<number[]> {
  const array = pointerResult(await host.send(set, "allObjects"));
  const count = pointerResult(await host.send(array, "count"));
  const result: number[] = [];
  for (let index = 0; index < count; index++)
    result.push(pointerResult(await host.send(array, "objectAtIndex:", [index])));
  return result;
}

function installQuery(host: ServiceHost, makePredicate: MakePredicate): void {
  host.hostClass(QUERY, "NSObject");
  const filters = new Filters(host);
  const values = installInstanceValues(
    host,
    QUERY,
    { words: { groupingType: Grouping.Title } },
    async (self) => {
      await filters.clear(self);
      host.destroy(self);
    },
  );
  const create = async (self: number, grouping: number, property: string, filter: number) => {
    const query = host.alloc(self);
    values.set(query, "groupingType", grouping);
    if (property) {
      const value = pointerResult(
        await host.send(host.classNamed("NSNumber"), "numberWithInt:", [filter]),
      );
      const predicate = await makePredicate(
        host.classNamed(PROPERTY_PREDICATE),
        value,
        host.string(property),
        COMPARISON_EQUAL,
      );
      await filters.replace(query, [predicate]);
    }
    return host.autorelease(query);
  };
  for (const [name, grouping, property, filter] of QUERIES)
    host.method(QUERY, true, name, (self) => create(self, grouping, property, filter));
  host.method(QUERY, false, "init", (self) => self);
  const assign = async (self: number, set: number) =>
    filters.replace(self, set ? await members(host, set) : []);
  host.method(QUERY, false, "initWithFilterPredicates:", async (self, args) => {
    await assign(self, args(Argument.First));
    return self;
  });
  host.method(QUERY, false, "setFilterPredicates:", (self, args) =>
    assign(self, args(Argument.First)),
  );
  host.method(QUERY, false, "filterPredicates", async (self) => {
    const predicates = filters.list(self);
    if (!predicates.length) return 0;
    return pointerResult(
      await host.send(host.classNamed("NSSet"), "setWithArray:", [host.array(predicates)]),
    );
  });
  host.method(QUERY, false, "addFilterPredicate:", (self, args) =>
    filters.add(self, args(Argument.First)),
  );
  host.method(QUERY, false, "removeFilterPredicate:", (self, args) =>
    filters.remove(self, args(Argument.First)),
  );
  // The library holds nothing, so no query has results.
  for (const name of ["items", "collections", "itemSections", "collectionSections"])
    host.method(QUERY, false, name, () => 0);
}
