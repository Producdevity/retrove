import { floatBits, floatFromBits } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import type { UiContext } from "../touch/context";
import { classPointer } from "../touch/context";
import type { Rect } from "../touch/view-data";
import { Axis, NO_INTRINSIC_METRIC, Priority } from "./attributes";
import { Constraints, SUPERVIEW_PLACEHOLDER, type Constraint } from "./model";
import { solveSystem, type Box, type SystemConstraint, type SystemView } from "./system";

type Host = Pick<
  UiContext,
  | "kit"
  | "stored"
  | "send"
  | "sendStructure"
  | "retain"
  | "releaseFromHost"
  | "lookup"
  | "read"
  | "names"
>;
const VIEW = "UIView";
const SIZE_WORDS = 2;
const FRAME_EPSILON = 1e-4;
export const HUGGING_KEY = "hugging";
export const COMPRESSION_KEY = "compression";
export const DEFAULT_HUGGING = Priority.DefaultLow;
export const DEFAULT_COMPRESSION = Priority.DefaultHigh;
const AXES = [Axis.Horizontal, Axis.Vertical] as const;

/** Auto Layout: the constraints each view holds, and the layout pass that solves them. */
export class AutoLayout {
  readonly constraints = new Constraints();
  readonly #flagged = new Set<number>();
  readonly #seen = new Set<number>();
  readonly #solved = new Set<number>();
  constructor(private readonly host: Host) {}

  #within(view: number, ancestor: number): boolean {
    for (let at = view; at; at = this.host.kit.data(at).parent) if (at === ancestor) return true;
    return false;
  }
  /** Marks a view and its superviews as needing layout, so the next pass solves from the top. */
  invalidate(view: number): void {
    for (let at = view; at; at = this.host.kit.data(at).parent)
      this.host.kit.data(at).needsLayout = true;
  }
  flag(view: number): void {
    this.#flagged.add(view);
    this.invalidate(view);
  }
  /** The base updateConstraints: the view's constraints are current. */
  cleared(view: number): void {
    this.#flagged.delete(view);
    this.#seen.add(view);
  }
  flagged(view: number): boolean {
    return this.#flagged.has(view);
  }
  /** The top of the part of the hierarchy whose frames constraints decide. */
  #root(view: number): number {
    const { kit } = this.host;
    let top = view;
    while (kit.data(top).constraintBased && kit.data(top).parent) top = kit.data(top).parent;
    return top;
  }
  #order(root: number): number[] {
    const found: number[] = [];
    const visit = (view: number): void => {
      found.push(view);
      for (const child of this.host.kit.data(view).children) visit(child);
    };
    visit(root);
    return found;
  }

  async install(owner: number, pointer: number, checked: boolean): Promise<void> {
    const constraint = this.constraints.get(pointer);
    if (!constraint) throw new GuestRaise(ExceptionName.InvalidArgument, "Not a layout constraint");
    const parentOf = (item: number): number => this.host.kit.data(item).parent || owner;
    if (constraint.firstItem === SUPERVIEW_PLACEHOLDER)
      constraint.firstItem = parentOf(constraint.secondItem);
    if (constraint.secondItem === SUPERVIEW_PLACEHOLDER)
      constraint.secondItem = parentOf(constraint.firstItem);
    if (
      checked &&
      [constraint.firstItem, constraint.secondItem].some(
        (item) => item && !this.#within(item, owner),
      )
    )
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Unable to install constraint on view.  Does the constraint reference something from outside the subtree of the view?  That's illegal.",
      );
    if (this.constraints.held(owner).includes(pointer)) return;
    this.host.retain(pointer);
    constraint.owner = owner;
    this.constraints.hold(owner, pointer);
    this.invalidate(owner);
  }
  async uninstall(owner: number, pointer: number): Promise<void> {
    if (!this.constraints.release(owner, pointer)) return;
    const constraint = this.constraints.get(pointer);
    if (constraint) constraint.owner = 0;
    this.invalidate(owner);
    await this.host.releaseFromHost(pointer);
  }
  /** Drops what a deallocated view held, and the constraints elsewhere that mention it. */
  async removeView(view: number): Promise<void> {
    this.#flagged.delete(view);
    this.#seen.delete(view);
    this.#solved.delete(view);
    const dropped = this.constraints.clear(view);
    for (const holder of [...this.constraints.views()])
      for (const pointer of this.constraints.held(holder)) {
        const constraint = this.constraints.get(pointer);
        if (constraint && (constraint.firstItem === view || constraint.secondItem === view))
          dropped.push(...(this.constraints.release(holder, pointer) ? [pointer] : []));
      }
    for (const pointer of dropped) await this.host.releaseFromHost(pointer);
  }
  endPass(): void {
    this.#solved.clear();
  }

  #overridesUpdate(view: number): boolean {
    const { lookup, read, names } = this.host;
    return (
      lookup(read(view), "updateConstraints") !==
      lookup(classPointer(names, VIEW), "updateConstraints")
    );
  }
  /** Sends updateConstraints, children first, to the views that asked or have never had it. */
  async update(root: number): Promise<void> {
    for (const view of this.#order(root).reverse()) {
      const first = !this.#seen.has(view) && this.#overridesUpdate(view);
      this.#seen.add(view);
      if (!this.#flagged.has(view) && !first) continue;
      this.#flagged.delete(view);
      await this.host.send(view, "updateConstraints");
    }
  }

  #priority(view: number, key: string, axis: number, fallback: number): number {
    return floatFromBits(this.host.stored.get(view, `${key}${axis}`, floatBits(fallback)));
  }
  async #intrinsic(view: number): Promise<readonly [number, number]> {
    const [width = NO_INTRINSIC_METRIC, height = NO_INTRINSIC_METRIC] =
      await this.host.sendStructure(view, "intrinsicContentSize", [], SIZE_WORDS);
    return [floatFromBits(width), floatFromBits(height)];
  }
  async #systemView(view: number, root: number, free: boolean): Promise<SystemView> {
    const data = this.host.kit.data(view);
    const [x, y, width, height] = data.frame;
    const [hugging, compression] = [
      [HUGGING_KEY, DEFAULT_HUGGING],
      [COMPRESSION_KEY, DEFAULT_COMPRESSION],
    ].map(([key, fallback]) =>
      AXES.map((axis) => this.#priority(view, String(key), axis, Number(fallback))),
    );
    const pair = (values: readonly number[] | undefined): readonly [number, number] => [
      values?.[Axis.Horizontal] ?? 0,
      values?.[Axis.Vertical] ?? 0,
    ];
    return {
      id: view,
      parent: view === root ? 0 : data.parent,
      pinned: !free,
      box: view === root ? { left: 0, top: 0, width, height } : { left: x, top: y, width, height },
      intrinsic: free ? await this.#intrinsic(view) : [NO_INTRINSIC_METRIC, NO_INTRINSIC_METRIC],
      hugging: pair(hugging),
      compression: pair(compression),
    };
  }
  /** The constraints held inside `root` whose items are still in their holder's subtree. */
  #collect(root: number): { views: number[]; constraints: SystemConstraint[] } {
    const items = new Set<number>([root]);
    const constraints: SystemConstraint[] = [];
    for (const holder of this.constraints.views()) {
      if (!this.#within(holder, root)) continue;
      for (const pointer of this.constraints.held(holder)) {
        const constraint = this.constraints.get(pointer);
        if (!constraint || !this.#valid(constraint, holder)) continue;
        for (const item of [constraint.firstItem, constraint.secondItem])
          for (
            let at = item;
            at && at !== root && !items.has(at);
            at = this.host.kit.data(at).parent
          )
            items.add(at);
        constraints.push(toSystem(constraint));
      }
    }
    return { views: this.#order(root).filter((view) => items.has(view)), constraints };
  }
  #valid(constraint: Constraint, holder: number): boolean {
    return [constraint.firstItem, constraint.secondItem].every(
      (item) => !item || this.#within(item, holder),
    );
  }
  async #build(
    root: number,
    fitting: boolean,
  ): Promise<{ views: SystemView[]; constraints: SystemConstraint[] } | undefined> {
    const { views, constraints } = this.#collect(root);
    if (!constraints.length && !fitting) return undefined;
    const system: SystemView[] = [];
    for (const view of views) {
      const free = view === root ? fitting : this.host.kit.data(view).constraintBased === true;
      system.push(await this.#systemView(view, root, free));
    }
    return { views: system, constraints };
  }

  /** UIView's layoutSubviews: solve from the top of the constraint-sized hierarchy. */
  async layout(view: number): Promise<void> {
    if (this.#solved.has(view)) return;
    const root = this.#root(view);
    await this.update(root);
    const built = await this.#build(root, false);
    for (const member of this.#order(root)) this.#solved.add(member);
    if (!built) return;
    const results = solveSystem(root, built.views, built.constraints);
    for (const item of built.views) {
      if (item.pinned) continue;
      const box = results.get(item.id);
      const parent = results.get(item.parent);
      if (box && parent) this.#apply(item.id, box, parent);
    }
  }
  #apply(view: number, box: Box, parent: Box): void {
    const { kit } = this.host;
    const next: Rect = [box.left - parent.left, box.top - parent.top, box.width, box.height];
    const current = kit.data(view).frame;
    if (next.every((value, index) => Math.abs(value - (current[index] ?? 0)) < FRAME_EPSILON))
      return;
    kit.setFrame(view, next);
  }
  /** systemLayoutSizeFittingSize:, for a view that sizes itself from its constraints. */
  async fitting(view: number, width: number, height: number): Promise<readonly [number, number]> {
    const { kit } = this.host;
    if (!kit.data(view).constraintBased) {
      const [, , boundsWidth, boundsHeight] = kit.data(view).bounds;
      return [boundsWidth, boundsHeight];
    }
    await this.update(view);
    const built = await this.#build(view, true);
    if (!built) return [0, 0];
    const box = solveSystem(view, built.views, built.constraints, { width, height }).get(view);
    return [box?.width ?? 0, box?.height ?? 0];
  }
}

function toSystem(constraint: Constraint): SystemConstraint {
  return {
    first: constraint.firstItem,
    firstAttribute: constraint.firstAttribute,
    relation: constraint.relation,
    second: constraint.secondItem,
    secondAttribute: constraint.secondAttribute,
    multiplier: constraint.multiplier,
    constant: constraint.constant,
    priority: constraint.priority,
  };
}
