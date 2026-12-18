import { floatBits } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { objectResult } from "../host";
import type { AttributeState } from "./attributes";
import { ElementCategory } from "./names";
import { poolKey, samePath, type Element, type Path, type Registration } from "./state";
import { pointerResult, type CollectionViews } from "./views";

const CELL_KIND = "UICollectionElementKindCell";
const NIB_OBJECTS = [0, 0];

/** Reuse pools, registrations and the creation of cells and supplementary views. */
export class Pools {
  constructor(private readonly views: CollectionViews) {}
  private get host() {
    return this.views.host;
  }
  /** Removes the view from the hierarchy and keeps it for reuse when it has an identifier. */
  async enqueue(self: number, element: Element): Promise<void> {
    if (this.host.parent(element.view)) await this.host.send(element.view, "removeFromSuperview");
    const identifier = this.views.reusables.states.get(element.view)?.identifier;
    if (!identifier) {
      await this.host.release(element.view);
      return;
    }
    const state = this.views.get(self),
      key = poolKey(element.category, element.kind, identifier),
      pool = state.reuse.get(key) ?? [];
    pool.push(element.view);
    state.reuse.set(key, pool);
  }
  async register(
    self: number,
    registration: Registration,
    category: number,
    kind: string,
    identifier: string,
  ): Promise<void> {
    const registry = this.views.get(self).registry,
      key = poolKey(category, kind, identifier),
      old = registry.get(key);
    if (registration.value)
      registry.set(key, { ...registration, value: this.host.retain(registration.value) });
    else registry.delete(key);
    if (old) await this.host.release(old.value);
  }
  /** An autoreleased view from a registered class or nib. */
  async instantiate(registration: Registration, frame: readonly number[]): Promise<number> {
    if (!registration.nib)
      return this.host.autorelease(
        objectResult(
          await this.host.send(
            this.host.alloc(registration.value),
            "initWithFrame:",
            frame.map(floatBits),
          ),
        ),
      );
    const objects = objectResult(
      await this.host.send(registration.value, "instantiateWithOwner:options:", NIB_OBJECTS),
    );
    const [view] = this.host.items(objects);
    const reusable = this.host.classNamed("UICollectionReusableView");
    if (
      this.host.items(objects).length !== 1 ||
      !view ||
      !(await this.host.send(view, "isKindOfClass:", [reusable]))
    )
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        "invalid nib registered for identifier - nib must contain exactly one top level object which must be a UICollectionReusableView instance",
      );
    return view;
  }
  private async frameOf(self: number, category: number, kind: string, path: Path) {
    const layout = this.views.get(self).layout;
    if (!layout) return [0, 0, 0, 0];
    const pointer = this.views.paths.create(path);
    try {
      const attributes = pointerResult(
        category === ElementCategory.Cell
          ? await this.host.send(layout, "layoutAttributesForItemAtIndexPath:", [pointer])
          : await this.host.send(
              layout,
              "layoutAttributesForSupplementaryViewOfKind:atIndexPath:",
              [this.host.string(kind), pointer],
            ),
      );
      return attributes ? [...this.views.attributes.get(attributes).frame] : [0, 0, 0, 0];
    } finally {
      await this.host.release(pointer);
    }
  }
  /** Takes a pooled view, or makes one from the registration; ownership moves to the autorelease pool. */
  async dequeue(
    self: number,
    category: number,
    kind: string,
    identifier: number,
    pathObject: number,
  ): Promise<number> {
    const state = this.views.get(self),
      name = this.host.text(identifier),
      key = poolKey(category, kind, name),
      pooled = state.reuse.get(key)?.pop();
    if (pooled) {
      await this.host.send(pooled, "prepareForReuse", [], true);
      return this.host.autorelease(pooled);
    }
    const registration = state.registry.get(key),
      path = this.views.path(pathObject);
    if (!registration)
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        `could not dequeue a view of kind: ${category === ElementCategory.Cell ? CELL_KIND : kind} with identifier ${name} - must register a nib or a class for the identifier or connect a prototype cell in a storyboard`,
      );
    const view = await this.instantiate(
      registration,
      path ? await this.frameOf(self, category, kind, path) : [0, 0, 0, 0],
    );
    await this.views.reusables.setIdentifier(view, identifier);
    return view;
  }
  /** Gets the view of an element from the data source or the layout's decoration registration. */
  async create(self: number, attributes: AttributeState): Promise<Element> {
    const state = this.views.get(self),
      path = attributes.path;
    let view: number;
    if (attributes.category === ElementCategory.Cell)
      view = await this.fromSource(self, "collectionView:cellForItemAtIndexPath:", [self], path);
    else if (attributes.category === ElementCategory.Supplementary)
      view = await this.fromSource(
        self,
        "collectionView:viewForSupplementaryElementOfKind:atIndexPath:",
        [self, attributes.kindObject],
        path,
      );
    else view = await this.decoration(self, attributes);
    this.host.retain(view);
    for (const [key, shown] of state.elements)
      if (shown.view === view) {
        state.elements.delete(key);
        await this.host.release(view);
      }
    if (attributes.category === ElementCategory.Cell) await this.mark(self, view, path);
    return {
      view,
      category: attributes.category,
      kind: attributes.kind,
      path,
      generation: -1,
    };
  }
  private async fromSource(self: number, selector: string, args: number[], path: Path) {
    const source = this.views.get(self).dataSource;
    if (!this.host.responds(source, selector))
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        `UICollectionView data source must implement ${selector}`,
      );
    const view = pointerResult(await this.views.ask(source, selector, args, path));
    if (!view)
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        `the view returned from -${selector} (item ${path[1]}, section ${path[0]}) is nil`,
      );
    return view;
  }
  private async decoration(self: number, attributes: AttributeState) {
    const layout = this.views.get(self).layout,
      registration = this.views.layouts.get(layout).decorations.get(attributes.kind);
    if (!registration)
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        `layout attributes for unknown decoration view kind: ${attributes.kind}`,
      );
    return this.instantiate(registration, attributes.frame);
  }
  private async mark(self: number, cell: number, path: Path): Promise<void> {
    const state = this.views.get(self),
      selected = state.selected.some((other) => samePath(other, path));
    if (selected !== this.views.reusables.get(cell).selected)
      await this.host.send(cell, "setSelected:", [Number(selected)]);
  }
}
