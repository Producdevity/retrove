import { AttributeType } from "../constants";
import type { CdHost } from "../host";
import { comparisonOrder, mergeSorted } from "../../foundation/host/sorting";
import type { SqlPaths, SqlScope } from "./sql";

const DESCRIPTOR = "NSSortDescriptor";
const UNSORTED: ReadonlySet<number> = new Set([
  ...[AttributeType.Transformable, AttributeType.Binary, AttributeType.Undefined],
]);

interface Descriptor {
  readonly pointer: number;
  readonly key: string | undefined;
  readonly ascending: boolean;
  readonly selector: string;
  /** Compares two values with the selector rather than in an app's own way. */
  readonly plain: boolean;
}
/** The order a request's sort descriptors ask for. */
export class Sorter {
  readonly #values = new Map<string, Map<number, number>>();
  private constructor(
    private readonly host: CdHost,
    readonly descriptors: readonly Descriptor[],
  ) {}
  static async read(host: CdHost, descriptors: number): Promise<Sorter> {
    const found: Descriptor[] = [];
    for (const pointer of descriptors ? host.items(descriptors) : []) {
      const key = await host.object(pointer, "key"),
        selector = await host.object(pointer, "selector");
      found.push({
        pointer,
        key: host.textOrNil(key),
        ascending: await host.truth(pointer, "ascending"),
        selector: selector ? host.core.registry.selectorName(selector) : "",
        plain:
          host.className(host.classOf(pointer)) === DESCRIPTOR &&
          !(await host.object(pointer, "comparator")),
      });
    }
    return new Sorter(host, found);
  }
  /** The same order in SQL; undefined when only messages to the values can tell. */
  sql(paths: SqlPaths, scope: SqlScope): string | undefined {
    const terms: string[] = [];
    for (const { key, ascending, selector, plain } of this.descriptors) {
      const path = plain && key !== undefined ? paths.path(scope.self.entity, key) : undefined;
      const column = path && paths.column(scope.self, path);
      if (!column || selector !== "compare:" || column.values.length) return undefined;
      if (column.type === undefined || UNSORTED.has(column.type)) return undefined;
      terms.push(`${column.sql}${ascending ? "" : " DESC"}`);
    }
    return terms.join(", ");
  }
  async #value(object: number, key: string): Promise<number> {
    let values = this.#values.get(key);
    if (!values) this.#values.set(key, (values = new Map<number, number>()));
    const known = values.get(object);
    if (known !== undefined) return known;
    const value = await this.host.object(object, "valueForKeyPath:", [this.host.string(key)]);
    values.set(object, value);
    return value;
  }
  async order(left: number, right: number): Promise<number> {
    for (const { pointer, key, ascending, selector, plain } of this.descriptors) {
      let order: number;
      if (plain) {
        const first = key === undefined ? left : await this.#value(left, key),
          second = key === undefined ? right : await this.#value(right, key);
        // A missing value comes before every other, as in SQL.
        order =
          first && second
            ? comparisonOrder(await this.host.send(first, selector, [second]))
            : Number(Boolean(first)) - Number(Boolean(second));
        if (!ascending) order = -order;
      } else
        order = comparisonOrder(
          await this.host.send(pointer, "compareObject:toObject:", [left, right]),
        );
      if (order) return order;
    }
    return 0;
  }
  sort(objects: readonly number[]): Promise<number[]> {
    if (!this.descriptors.length) return Promise.resolve([...objects]);
    return mergeSorted(objects, (left, right) => this.order(left, right));
  }
  /** Puts an object in its place in a sorted list. */
  async insert(objects: number[], object: number): Promise<void> {
    let [low, high] = [0, objects.length];
    if (!this.descriptors.length) low = high;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((await this.order(objects[middle] ?? 0, object)) <= 0) low = middle + 1;
      else high = middle;
    }
    objects.splice(low, 0, object);
  }
}
