import type { ContextState } from "../object/state";
import type { Contexts } from "../context/contexts";
import { storedAttributes } from "../model/structure";
import type { Row } from "../store/cells";
import type { Fetching, Query } from "./fetching";
import { RowValues, type ResultColumn } from "./groups";
import { followPath } from "./paths";
import { mapOperands } from "./predicates";
import type { RequestState } from "./request-state";
import { Sorter } from "./sorting";

interface Entry {
  readonly dictionary: number;
  readonly key: string;
}
/** Requests for dictionaries, which show the records as last saved. */
export class DictionaryFetch {
  constructor(
    private readonly contexts: Contexts,
    private readonly fetching: Fetching,
  ) {}
  async execute(context: ContextState, query: Query, request: RequestState): Promise<number[]> {
    const { objects } = this.contexts,
      { host, models } = objects;
    let top = context;
    while (top.parent) top = top.parent;
    const values = new RowValues(objects, query.entity, top.coordinator?.stores ?? []);
    const listed = (array: number): ResultColumn[] =>
      (array ? host.items(array) : []).map((item) => values.column(models, item));
    const groups = listed(request.groupBy),
      columns = request.properties
        ? listed(request.properties)
        : storedAttributes(query.entity).map(({ pointer }) => values.column(models, pointer));
    const grouped = groups.length > 0 || columns.some((column) => column.aggregate);
    const presorted = query.sorter.descriptors.every(({ key }) => {
      const path = key === undefined ? undefined : followPath(query.entity, key);
      return path && !("missing" in path);
    });
    const paged = presorted && !grouped && !request.distinct;
    const rows = await this.fetching.rows(context, {
      ...query,
      ...(!presorted && { sorter: await Sorter.read(host, 0) }),
      ...(!paged && { limit: 0, offset: 0 }),
    });
    const entries: Entry[] = [],
      seen = new Set<string>();
    for (const group of grouped ? await this.#groups(values, groups, rows) : rows.map(alone)) {
      const entry = await this.#entry(values, columns, group);
      if (request.having && !(await this.#has(values, request.having, columns, group))) continue;
      if (request.distinct && seen.has(entry.key)) continue;
      seen.add(entry.key);
      entries.push(entry);
    }
    let found = entries.map((entry) => entry.dictionary);
    if (!presorted) found = await query.sorter.sort(found);
    return paged
      ? found
      : found.slice(query.offset, query.limit ? query.offset + query.limit : undefined);
  }
  /** Records with the same values in the columns grouped by; all of them without such columns. */
  async #groups(
    values: RowValues,
    columns: readonly ResultColumn[],
    rows: readonly Row[],
  ): Promise<Row[][]> {
    if (!columns.length) return [[...rows]];
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      const keys: string[] = [];
      for (const { operand } of columns)
        keys.push(values.same(await values.evaluate(operand, [row])));
      const key = JSON.stringify(keys),
        group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }
    return [...groups.values()];
  }
  async #entry(
    values: RowValues,
    columns: readonly ResultColumn[],
    rows: readonly Row[],
  ): Promise<Entry> {
    const pairs: [string, number][] = [],
      keys: string[] = [];
    for (const column of columns) {
      const value = await values.result(column, rows);
      if (value) pairs.push([column.name, value]);
      keys.push(values.same(value));
    }
    return {
      dictionary: this.contexts.objects.host.dictionary(pairs),
      key: JSON.stringify(keys),
    };
  }
  /** Asks the having predicate about a group; it can use the names of the columns too. */
  async #has(
    values: RowValues,
    predicate: number,
    columns: readonly ResultColumn[],
    rows: readonly Row[],
  ): Promise<boolean> {
    const node = await this.fetching.predicates.parsed(predicate);
    if (!node) return true;
    const bound = await mapOperands(node, async (operand) => {
      const name =
        operand.kind === "variable" ? operand.name : operand.kind === "path" ? operand.path : "";
      const column = columns.find((candidate) => candidate.name === name);
      const pointer = await (column ? values.result(column, rows) : values.evaluate(operand, rows));
      return { kind: "object", pointer };
    });
    return this.fetching.predicates.matches(bound, 0);
  }
}
const alone = (row: Row): Row[] => [row];
