import { WORD_BYTES } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult, structureMethod } from "../host";
import type { CollectionHost } from "./host";
import type { LayoutStates } from "./layout-state";
import { CollectionClass, SIZE_WORDS } from "./names";
import type { CollectionViews } from "./views";

interface ContextState {
  everything: boolean;
  counts: boolean;
}
const NO_HOOKS = [
  "prepareLayout",
  "prepareForCollectionViewUpdates:",
  "finalizeCollectionViewUpdates",
  "prepareForAnimatedBoundsChange:",
  "finalizeAnimatedBoundsChange",
  "prepareForTransitionFromLayout:",
  "prepareForTransitionToLayout:",
  "finalizeLayoutTransition",
] as const;
const NIL_ATTRIBUTES = [
  "layoutAttributesForElementsInRect:",
  "layoutAttributesForItemAtIndexPath:",
  "layoutAttributesForSupplementaryViewOfKind:atIndexPath:",
  "layoutAttributesForDecorationViewOfKind:atIndexPath:",
  "initialLayoutAttributesForAppearingItemAtIndexPath:",
  "finalLayoutAttributesForDisappearingItemAtIndexPath:",
  "initialLayoutAttributesForAppearingSupplementaryElementOfKind:atIndexPath:",
  "finalLayoutAttributesForDisappearingSupplementaryElementOfKind:atIndexPath:",
  "initialLayoutAttributesForAppearingDecorationElementOfKind:atIndexPath:",
  "finalLayoutAttributesForDisappearingDecorationElementOfKind:atIndexPath:",
] as const;
const EMPTY_INDEX_PATHS = [
  "indexPathsToDeleteForSupplementaryViewOfKind:",
  "indexPathsToDeleteForDecorationViewOfKind:",
  "indexPathsToInsertForSupplementaryViewOfKind:",
  "indexPathsToInsertForDecorationViewOfKind:",
] as const;

/** UICollectionViewLayout, which lays out nothing until a subclass overrides the queries. */
export class LayoutBindings {
  private readonly contexts = new Map<number, ContextState>();
  constructor(
    private readonly host: CollectionHost,
    private readonly states: LayoutStates,
    private readonly views: CollectionViews,
  ) {}
  private method(selector: string, body: HostMethod, classMethod = false): void {
    this.host.method(CollectionClass.Layout, classMethod, selector, body);
  }
  private point(selector: string): void {
    this.host.structure(
      CollectionClass.Layout,
      false,
      selector,
      structureMethod((_self, args, out) => {
        for (let index = 0; index < SIZE_WORDS; index++)
          this.host.write(out + index * WORD_BYTES, args(index));
      }),
    );
  }
  install(): void {
    this.host.hostClass(CollectionClass.Invalidation, "NSObject");
    this.host.hostClass(CollectionClass.FlowInvalidation, CollectionClass.Invalidation);
    this.method(
      "layoutAttributesClass",
      () => this.host.classNamed(CollectionClass.Attributes),
      true,
    );
    this.method(
      "invalidationContextClass",
      () => this.host.classNamed(CollectionClass.Invalidation),
      true,
    );
    this.method("initWithCoder:", (self) => self);
    this.method("collectionView", (self) => this.states.get(self).view);
    for (const selector of NO_HOOKS) this.method(selector, () => {});
    for (const selector of NIL_ATTRIBUTES) this.method(selector, () => 0);
    for (const selector of EMPTY_INDEX_PATHS) this.method(selector, () => this.host.array([]));
    this.method("shouldInvalidateLayoutForBoundsChange:", () => 0);
    this.host.structure(
      CollectionClass.Layout,
      false,
      "collectionViewContentSize",
      structureMethod((_self, _args, out) => {
        for (let index = 0; index < SIZE_WORDS; index++)
          this.host.write(out + index * WORD_BYTES, 0);
      }),
    );
    this.point("targetContentOffsetForProposedContentOffset:");
    this.point("targetContentOffsetForProposedContentOffset:withScrollingVelocity:");
    this.invalidation();
    this.decorations();
    this.method("dealloc", async (self) => {
      const state = this.states.states.get(self);
      this.states.states.delete(self);
      for (const registration of state?.decorations.values() ?? [])
        await this.host.release(registration.value);
      this.host.destroy(self);
    });
  }
  private invalidation(): void {
    const context = (selector: string, body: HostMethod) =>
      this.host.method(CollectionClass.Invalidation, false, selector, body);
    for (const [getter, field] of [
      ["invalidateEverything", "everything"],
      ["invalidateDataSourceCounts", "counts"],
    ] as const)
      context(getter, (self) => Number(this.contexts.get(self)?.[field] ?? false));
    const flags = new Map<number, [boolean, boolean]>();
    for (const [index, name] of [
      "invalidateFlowLayoutDelegateMetrics",
      "invalidateFlowLayoutAttributes",
    ].entries()) {
      this.host.method(CollectionClass.FlowInvalidation, false, name, (self) =>
        Number(flags.get(self)?.[index] ?? false),
      );
      this.host.method(
        CollectionClass.FlowInvalidation,
        false,
        `set${name[0]?.toUpperCase() ?? ""}${name.slice(1)}:`,
        (self, args) => {
          const entry = flags.get(self) ?? [false, false];
          entry[index] = Boolean(args(Argument.First));
          flags.set(self, entry);
        },
      );
    }
    context("dealloc", (self) => {
      this.contexts.delete(self);
      flags.delete(self);
      this.host.destroy(self);
    });
    this.method("invalidationContextForBoundsChange:", async (self) =>
      this.host.autorelease(await this.newContext(self, false)),
    );
    this.method("invalidateLayout", async (self) => {
      const context = await this.newContext(self, true);
      try {
        await this.host.send(self, "invalidateLayoutWithContext:", [context]);
      } finally {
        await this.host.release(context);
      }
    });
    this.method("invalidateLayoutWithContext:", (self) => {
      const view = this.states.get(self).view;
      if (view) this.views.invalidate(view);
    });
  }
  private async newContext(layout: number, everything: boolean): Promise<number> {
    const klass = objectResult(
        await this.host.send(this.host.read(layout), "invalidationContextClass"),
      ),
      context = objectResult(await this.host.send(this.host.alloc(klass), "init"));
    this.contexts.set(context, { everything, counts: false });
    return context;
  }
  private decorations(): void {
    for (const [selector, nib] of [
      ["registerClass:forDecorationViewOfKind:", false],
      ["registerNib:forDecorationViewOfKind:", true],
    ] as const)
      this.method(selector, async (self, args) => {
        const registry = this.states.get(self).decorations,
          kind = this.host.text(args(Argument.Second)),
          value = args(Argument.First),
          old = registry.get(kind);
        if (value) registry.set(kind, { nib, value: this.host.retain(value) });
        else registry.delete(kind);
        if (old) await this.host.release(old.value);
      });
  }
}
