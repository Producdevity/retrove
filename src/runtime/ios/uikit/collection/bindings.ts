import { floatFromBits, GeometryField } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { NOT_FOUND } from "../../foundation/index-paths";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult, type Rectangle } from "../host";
import { CollectionClass, ElementCategory, Key } from "./names";
import type { CollectionSelection } from "./selection";
import { reloadedItems, reloadedSections, updateItems, type UpdateItems } from "./update-items";
import { shiftSelection, type Update } from "./updates";
import { integerResult, type CollectionViews } from "./views";
import type { Path } from "./state";

const LAYOUT_ARGUMENT = 4;
const NIL_LAYOUT = "UICollectionView must be initialized with a non-nil layout parameter";

function readRect(args: (index: number) => number): Rectangle {
  return [
    floatFromBits(args(GeometryField.X)),
    floatFromBits(args(GeometryField.Y)),
    floatFromBits(args(GeometryField.Width)),
    floatFromBits(args(GeometryField.Height)),
  ];
}

/** UICollectionView: initialization, properties, reloading, registration and updates. */
export class CollectionBindings {
  constructor(
    private readonly views: CollectionViews,
    private readonly selection: CollectionSelection,
    private readonly items: UpdateItems,
  ) {}
  private get host() {
    return this.views.host;
  }
  method(selector: string, implementation: HostMethod): void {
    this.host.method(CollectionClass.View, false, selector, implementation);
  }
  /** Reloads now, or at the end of the outermost batch of updates. */
  async changed(self: number): Promise<void> {
    const state = this.views.get(self);
    if (state.updates > 0) return;
    const changes = state.changes.splice(0),
      { layout } = state;
    await this.views.refresh(self);
    if (changes.length && layout)
      await this.host.send(layout, "prepareForCollectionViewUpdates:", [
        this.host.array(changes.map((item) => this.items.create(item))),
      ]);
    await this.views.tile(self);
    if (changes.length && layout) await this.host.send(layout, "finalizeCollectionViewUpdates");
  }
  install(): void {
    this.initializers();
    this.properties();
    this.registration();
    this.updates();
  }
  private async setup(self: number, frame: Rectangle | undefined, layout: number) {
    if (!layout) throw new GuestRaise(ExceptionName.InvalidArgument, NIL_LAYOUT);
    if (frame) this.host.setFrame(self, frame);
    await this.views.setLayout(self, layout);
    return self;
  }
  private initializers(): void {
    for (const selector of ["init", "initWithFrame:"])
      this.method(selector, () => {
        throw new GuestRaise(ExceptionName.InvalidArgument, NIL_LAYOUT);
      });
    this.method("initWithFrame:collectionViewLayout:", (self, args) =>
      this.setup(self, readRect(args), args(LAYOUT_ARGUMENT)),
    );
    this.method("initWithCoder:", async (self, args) => {
      const coder = args(Argument.First),
        key = this.host.string(Key.Layout);
      await this.host.decodeView(self, coder);
      const layout = (await this.host.send(coder, "containsValueForKey:", [key]))
        ? objectResult(await this.host.send(coder, "decodeObjectForKey:", [key]))
        : 0;
      return this.setup(self, undefined, layout);
    });
    this.method("layoutSubviews", async (self) => {
      const state = this.views.get(self);
      if (state.background) this.host.setFrame(state.background, [...this.host.view(self).bounds]);
      await this.views.tile(self);
    });
    this.method("dealloc", async (self) => {
      await this.views.destroy(self);
      this.views.scrolls.states.delete(self);
      await this.host.deallocateView(self);
    });
  }
  private properties(): void {
    this.method("dataSource", (self) => this.views.get(self).dataSource);
    this.method("setDataSource:", (self, args) => {
      this.views.get(self).dataSource = args(Argument.First);
    });
    this.method("collectionViewLayout", (self) => this.views.get(self).layout);
    for (const selector of [
      "setCollectionViewLayout:",
      "setCollectionViewLayout:animated:",
      "setCollectionViewLayout:animated:completion:",
    ])
      this.method(selector, async (self, args) => {
        const layout = args(Argument.First);
        if (!layout) throw new GuestRaise(ExceptionName.InvalidArgument, NIL_LAYOUT);
        await this.views.setLayout(self, layout);
        await this.views.tile(self);
        const completion = selector.endsWith("completion:") ? args(Argument.Third) : 0;
        if (completion) await this.host.callBlock(completion, [1]);
      });
    for (const [getter, setter, field] of [
      ["allowsSelection", "setAllowsSelection:", "allowsSelection"],
      ["allowsMultipleSelection", "setAllowsMultipleSelection:", "allowsMultiple"],
    ] as const) {
      this.method(getter, (self) => Number(this.views.get(self)[field]));
      this.method(setter, async (self, args) => {
        this.views.get(self)[field] = Boolean(args(Argument.First));
        if (!this.views.get(self).allowsSelection) await this.selection.clear(self);
      });
    }
    this.method("backgroundView", (self) => this.views.get(self).background);
    this.method("setBackgroundView:", async (self, args) => {
      const state = this.views.get(self),
        old = state.background,
        view = args(Argument.First);
      if (old === view) return;
      state.background = view ? this.host.retain(view) : 0;
      if (old) {
        if (this.host.parent(old) === self) await this.host.send(old, "removeFromSuperview");
        await this.host.release(old);
      }
      if (view) await this.host.send(self, "insertSubview:atIndex:", [view, 0]);
      this.host.view(self).needsLayout = true;
    });
  }
  private registration(): void {
    for (const [selector, nib] of [
      ["registerClass:forCellWithReuseIdentifier:", false],
      ["registerNib:forCellWithReuseIdentifier:", true],
    ] as const)
      this.method(selector, (self, args) =>
        this.views.pools.register(
          self,
          { nib, value: args(Argument.First) },
          ElementCategory.Cell,
          "",
          this.host.text(args(Argument.Second)),
        ),
      );
    for (const [selector, nib] of [
      ["registerClass:forSupplementaryViewOfKind:withReuseIdentifier:", false],
      ["registerNib:forSupplementaryViewOfKind:withReuseIdentifier:", true],
    ] as const)
      this.method(selector, (self, args) =>
        this.views.pools.register(
          self,
          { nib, value: args(Argument.First) },
          ElementCategory.Supplementary,
          this.host.text(args(Argument.Second)),
          this.host.text(args(Argument.Third)),
        ),
      );
    this.method("dequeueReusableCellWithReuseIdentifier:forIndexPath:", (self, args) =>
      this.views.pools.dequeue(
        self,
        ElementCategory.Cell,
        "",
        args(Argument.First),
        args(Argument.Second),
      ),
    );
    this.method(
      "dequeueReusableSupplementaryViewOfKind:withReuseIdentifier:forIndexPath:",
      (self, args) =>
        this.views.pools.dequeue(
          self,
          ElementCategory.Supplementary,
          this.host.text(args(Argument.First)),
          args(Argument.Second),
          args(Argument.Third),
        ),
    );
  }
  private async apply(self: number, update: Update): Promise<void> {
    const state = this.views.get(self);
    state.selected = shiftSelection(state.selected, update);
    state.changes.push(...updateItems(update));
    await this.changed(self);
  }
  private async indexSet(set: number): Promise<number[]> {
    const found: number[] = [];
    let index = integerResult(await this.host.send(set, "firstIndex"));
    while (index !== NOT_FOUND && index >= 0) {
      found.push(index);
      index = integerResult(await this.host.send(set, "indexGreaterThanIndex:", [index]));
    }
    return found;
  }
  private paths(array: number): Path[] {
    const found: Path[] = [];
    for (const pointer of this.host.items(array)) {
      const path = this.views.path(pointer);
      if (path) found.push(path);
    }
    return found;
  }
  private updates(): void {
    this.method("reloadData", async (self) => {
      this.views.get(self).selected = [];
      await this.changed(self);
    });
    this.method("performBatchUpdates:completion:", async (self, args) => {
      const state = this.views.get(self),
        updates = args(Argument.First),
        completion = args(Argument.Second);
      state.updates++;
      try {
        if (updates) await this.host.callBlock(updates, []);
      } finally {
        state.updates--;
      }
      await this.changed(self);
      if (completion) await this.host.callBlock(completion, [1]);
    });
    for (const [selector, kind] of [
      ["insertItemsAtIndexPaths:", "insertItems"],
      ["deleteItemsAtIndexPaths:", "deleteItems"],
    ] as const)
      this.method(selector, (self, args) =>
        this.apply(self, { kind, paths: this.paths(args(Argument.First)) }),
      );
    for (const [selector, kind] of [
      ["insertSections:", "insertSections"],
      ["deleteSections:", "deleteSections"],
    ] as const)
      this.method(selector, async (self, args) =>
        this.apply(self, { kind, sections: await this.indexSet(args(Argument.First)) }),
      );
    this.method("reloadItemsAtIndexPaths:", (self, args) => {
      this.views.get(self).changes.push(...reloadedItems(this.paths(args(Argument.First))));
      return this.changed(self);
    });
    this.method("reloadSections:", async (self, args) => {
      const sections = await this.indexSet(args(Argument.First));
      this.views.get(self).changes.push(...reloadedSections(sections));
      await this.changed(self);
    });
    this.method("moveItemAtIndexPath:toIndexPath:", (self, args) => {
      const from = this.views.path(args(Argument.First)),
        to = this.views.path(args(Argument.Second));
      return from && to ? this.apply(self, { kind: "moveItem", from, to }) : undefined;
    });
    this.method("moveSection:toSection:", (self, args) =>
      this.apply(self, {
        kind: "moveSection",
        from: args(Argument.First),
        to: args(Argument.Second),
      }),
    );
  }
}
