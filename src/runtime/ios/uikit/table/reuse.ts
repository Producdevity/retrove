import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { objectResult } from "../host";
import { CellStyle } from "./model";
import type { Registration, TableState } from "./state";
import type { TableViews } from "./table-views";

const NIB_OBJECTS = [0, 0];
export type ReuseKind = "cell" | "header";
const Kind = {
  cell: { class: "UITableViewCell", name: "a cell" },
  header: { class: "UITableViewHeaderFooterView", name: "a header or footer view" },
} as const;

function registryKey(kind: ReuseKind, identifier: string): string {
  return `${kind}:${identifier}`;
}

/** Reuse pools, registrations and the creation of cells and header or footer views. */
export class ReusePools {
  constructor(private readonly tables: TableViews) {}
  private get host() {
    return this.tables.host;
  }
  private pools(state: TableState, kind: ReuseKind) {
    return kind === "cell" ? state.reuse : state.headerReuse;
  }
  private identifier(kind: ReuseKind, view: number): string | undefined {
    return (kind === "cell" ? this.tables.cells.states : this.tables.headers.states).get(view)
      ?.reuse;
  }
  async register(
    self: number,
    registration: Registration,
    kind: ReuseKind,
    identifier: string,
  ): Promise<void> {
    const registry = this.tables.get(self).registry,
      key = registryKey(kind, identifier),
      old = registry.get(key);
    if (registration.value)
      registry.set(key, { ...registration, value: this.host.retain(registration.value) });
    else registry.delete(key);
    if (old) await this.host.release(old.value);
  }
  /** Removes the view from the table and keeps it for reuse when it has an identifier. */
  async enqueue(state: TableState, kind: ReuseKind, view: number): Promise<void> {
    if (this.host.parent(view)) await this.host.send(view, "removeFromSuperview");
    const identifier = this.identifier(kind, view);
    if (!identifier) {
      await this.host.release(view);
      return;
    }
    const pools = this.pools(state, kind),
      pool = pools.get(identifier) ?? [];
    pool.push(view);
    pools.set(identifier, pool);
  }
  /** A pooled view, else one made from the registration; ownership moves to the autorelease pool. */
  async dequeue(
    self: number,
    kind: ReuseKind,
    identifier: string,
    required: boolean,
  ): Promise<number> {
    const state = this.tables.get(self),
      pooled = this.pools(state, kind).get(identifier)?.pop();
    if (pooled) {
      await this.host.send(pooled, "prepareForReuse", [], true);
      return this.host.autorelease(pooled);
    }
    const registration = state.registry.get(registryKey(kind, identifier));
    if (!registration) {
      if (!required) return 0;
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        `unable to dequeue ${Kind[kind].name} with identifier ${identifier} - must register a nib or a class for the identifier or connect a prototype cell in a storyboard`,
      );
    }
    const view = await this.instantiate(kind, registration, identifier);
    const states = kind === "cell" ? this.tables.cells : this.tables.headers;
    states.identify(view, this.host.string(identifier));
    return view;
  }
  private async instantiate(
    kind: ReuseKind,
    registration: Registration,
    identifier: string,
  ): Promise<number> {
    if (!registration.nib) {
      const initializer =
          kind === "cell" ? "initWithStyle:reuseIdentifier:" : "initWithReuseIdentifier:",
        args = kind === "cell" ? [CellStyle.Default] : [],
        view = objectResult(
          await this.host.send(this.host.alloc(registration.value), initializer, [
            ...args,
            this.host.string(identifier),
          ]),
        );
      return this.host.autorelease(view);
    }
    const objects = objectResult(
        await this.host.send(registration.value, "instantiateWithOwner:options:", NIB_OBJECTS),
      ),
      items = this.host.items(objects),
      [view] = items,
      expected = this.host.classNamed(Kind[kind].class);
    if (items.length !== 1 || !view || !(await this.host.send(view, "isKindOfClass:", [expected])))
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        `invalid nib registered for identifier (${identifier}) - nib must contain exactly one top level object which must be a ${Kind[kind].class} instance`,
      );
    return view;
  }
}
