import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult, structureMethod } from "../host";
import type { LayoutAttributes } from "./attributes";
import { decodeFlow } from "./flow-decode";
import { FlowSource, type FlowDefaults } from "./flow-source";
import { flow, ScrollDirection, type FlowResult, type Rect, type Size } from "./flow";
import { overlaps, readRect, sizeOf } from "./geometry";
import type { CollectionHost } from "./host";
import type { LayoutStates } from "./layout-state";
import {
  CollectionClass,
  DEFAULT_ITEM_SIZE,
  DEFAULT_SPACING,
  ElementCategory,
  ElementKind,
} from "./names";
import { elementKey, type Path } from "./state";
import type { CollectionViews } from "./views";

interface FlowState extends FlowDefaults {
  direction: number;
  computed: { result: FlowResult; attributes: Map<string, number> } | undefined;
}
type Measure = "itemSize" | "header" | "footer";
type Spacing = "lineSpacing" | "itemSpacing";
const INSET_FIELDS = [Argument.First, Argument.Second, Argument.Third, Argument.Fourth] as const;

/** UICollectionViewFlowLayout: lines of items per section, with optional headers and footers. */
export class FlowBindings {
  private readonly flows = new Map<number, FlowState>();
  private readonly source: FlowSource;
  constructor(
    private readonly host: CollectionHost,
    private readonly layouts: LayoutStates,
    private readonly views: CollectionViews,
    private readonly attributes: LayoutAttributes,
  ) {
    this.source = new FlowSource(host, views);
  }
  private get(self: number): FlowState {
    let state = this.flows.get(self);
    if (!state) {
      state = {
        itemSize: [DEFAULT_ITEM_SIZE, DEFAULT_ITEM_SIZE],
        lineSpacing: DEFAULT_SPACING,
        itemSpacing: DEFAULT_SPACING,
        inset: [0, 0, 0, 0],
        header: [0, 0],
        footer: [0, 0],
        direction: ScrollDirection.Vertical,
        computed: undefined,
      };
      this.flows.set(self, state);
    }
    return state;
  }
  private method(selector: string, body: HostMethod): void {
    this.host.method(CollectionClass.Flow, false, selector, body);
  }
  private async changed(self: number): Promise<void> {
    await this.host.send(self, "invalidateLayout");
  }
  install(): void {
    this.properties();
    this.queries();
    this.method("initWithCoder:", async (self, args) => {
      Object.assign(this.get(self), await decodeFlow(this.host, args(Argument.First)));
      return self;
    });
    this.method("shouldInvalidateLayoutForBoundsChange:", (self, args) => {
      const view = this.layouts.get(self).view,
        [width, height] = sizeOf(view ? this.views.get(view).bounds : []),
        next = sizeOf(readRect(args));
      return Number(next[0] !== width || next[1] !== height);
    });
    this.method("dealloc", async (self) => {
      await this.drop(this.flows.get(self));
      this.flows.delete(self);
      this.layouts.states.delete(self);
      this.host.destroy(self);
    });
  }
  private async drop(state: FlowState | undefined): Promise<void> {
    const computed = state?.computed;
    if (state) state.computed = undefined;
    for (const pointer of computed?.attributes.values() ?? []) await this.host.release(pointer);
  }
  private write(out: number, values: readonly number[]): void {
    values.forEach((value, index) => this.host.write(out + index * WORD_BYTES, floatBits(value)));
  }
  private sizeProperty(getter: string, setter: string, field: Measure): void {
    this.host.structure(
      CollectionClass.Flow,
      false,
      getter,
      structureMethod((self, _args, out) => this.write(out, this.get(self)[field])),
    );
    this.method(setter, (self, args) => {
      this.get(self)[field] = [
        floatFromBits(args(Argument.First)),
        floatFromBits(args(Argument.Second)),
      ];
      return this.changed(self);
    });
  }
  private properties(): void {
    this.sizeProperty("itemSize", "setItemSize:", "itemSize");
    this.sizeProperty("headerReferenceSize", "setHeaderReferenceSize:", "header");
    this.sizeProperty("footerReferenceSize", "setFooterReferenceSize:", "footer");
    for (const [getter, setter, field] of [
      ["minimumLineSpacing", "setMinimumLineSpacing:", "lineSpacing"],
      ["minimumInteritemSpacing", "setMinimumInteritemSpacing:", "itemSpacing"],
    ] as const satisfies readonly (readonly [string, string, Spacing])[]) {
      this.method(getter, (self) => floatBits(this.get(self)[field]));
      this.method(setter, (self, args) => {
        this.get(self)[field] = floatFromBits(args(Argument.First));
        return this.changed(self);
      });
    }
    this.method("scrollDirection", (self) => this.get(self).direction);
    this.method("setScrollDirection:", (self, args) => {
      this.get(self).direction = args(Argument.First);
      return this.changed(self);
    });
    this.host.structure(
      CollectionClass.Flow,
      false,
      "sectionInset",
      structureMethod((self, _args, out) => this.write(out, this.get(self).inset)),
    );
    this.method("setSectionInset:", (self, args) => {
      const [top = 0, left = 0, bottom = 0, right = 0] = INSET_FIELDS.map((index) =>
        floatFromBits(args(index)),
      );
      this.get(self).inset = [top, left, bottom, right];
      return this.changed(self);
    });
  }
  private async prepare(self: number): Promise<void> {
    const state = this.get(self),
      view = this.layouts.get(self).view;
    await this.drop(state);
    if (!view) return;
    const sections = await this.source.sections(view, self, state),
      [width, height] = sizeOf(this.host.view(view).bounds);
    state.computed = {
      result: flow(state.direction, [width, height], sections),
      attributes: new Map(),
    };
  }
  private async attributesFor(
    self: number,
    category: number,
    kind: string,
    path: Path,
    frame: Rect,
  ): Promise<number> {
    const computed = this.get(self).computed;
    if (!computed) return 0;
    const key = elementKey(category, kind, path),
      cached = computed.attributes.get(key);
    if (cached) return cached;
    const klass = objectResult(await this.host.send(this.host.read(self), "layoutAttributesClass")),
      pointer = await this.attributes.create(klass, {
        path,
        category,
        kind,
        ...(kind ? { kindObject: this.host.string(kind) } : {}),
      });
    this.attributes.get(pointer).frame = [...frame];
    computed.attributes.set(key, this.host.retain(pointer));
    return pointer;
  }
  private frames(self: number): FlowResult | undefined {
    return this.get(self).computed?.result;
  }
  private async everything(self: number, rect: Rect): Promise<number[]> {
    const found: number[] = [];
    for (const [section, frames] of (this.frames(self)?.sections ?? []).entries()) {
      const supplementary: [string, Rect | undefined][] = [
        [ElementKind.Header, frames.header],
        [ElementKind.Footer, frames.footer],
      ];
      for (const [kind, frame] of supplementary)
        if (frame && overlaps(frame, rect))
          found.push(
            await this.attributesFor(
              self,
              ElementCategory.Supplementary,
              kind,
              [section, 0],
              frame,
            ),
          );
      for (const [item, frame] of frames.items.entries())
        if (overlaps(frame, rect))
          found.push(
            await this.attributesFor(self, ElementCategory.Cell, "", [section, item], frame),
          );
    }
    return found;
  }
  private queries(): void {
    this.method("prepareLayout", (self) => this.prepare(self));
    this.host.structure(
      CollectionClass.Flow,
      false,
      "collectionViewContentSize",
      structureMethod((self, _args, out) =>
        this.write(out, this.frames(self)?.content ?? ([0, 0] satisfies Size)),
      ),
    );
    this.method("layoutAttributesForElementsInRect:", async (self, args) =>
      this.host.array(await this.everything(self, readRect(args))),
    );
    this.method("layoutAttributesForItemAtIndexPath:", (self, args) => {
      const path = this.views.path(args(Argument.First)),
        frame = path && this.frames(self)?.sections[path[0]]?.items[path[1]];
      return path && frame ? this.attributesFor(self, ElementCategory.Cell, "", path, frame) : 0;
    });
    this.method("layoutAttributesForSupplementaryViewOfKind:atIndexPath:", (self, args) => {
      const kind = this.host.text(args(Argument.First)),
        found = this.views.path(args(Argument.Second)),
        path: Path | undefined = found && [found[0], 0],
        section = path && this.frames(self)?.sections[path[0]],
        frame = kind === ElementKind.Header ? section?.header : section?.footer;
      return path && frame
        ? this.attributesFor(self, ElementCategory.Supplementary, kind, path, frame)
        : 0;
    });
  }
}
