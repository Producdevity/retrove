import { floatBits, floatFromBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult } from "../host";
import { ElementCategory, HALF, ScrollPosition } from "./names";
import type { CollectionSelection } from "./selection";
import type { Path } from "./state";
import type { CollectionViews } from "./views";

type Frame = readonly [number, number, number, number];

/** The scroll offset that puts a frame where the position bits ask for it. */
export function offsetFor(
  frame: Frame,
  bounds: Frame,
  position: number,
): readonly [number, number] {
  const [x, y, width, height] = frame,
    [boundsX, boundsY, boundsWidth, boundsHeight] = bounds;
  let left = boundsX,
    top = boundsY;
  if (position & ScrollPosition.Top) top = y;
  else if (position & ScrollPosition.CenteredVertically)
    top = y + height / HALF - boundsHeight / HALF;
  else if (position & ScrollPosition.Bottom) top = y + height - boundsHeight;
  if (position & ScrollPosition.Left) left = x;
  else if (position & ScrollPosition.CenteredHorizontally)
    left = x + width / HALF - boundsWidth / HALF;
  else if (position & ScrollPosition.Right) left = x + width - boundsWidth;
  return [left, top];
}

/** UICollectionView queries, selection calls, scrolling and touches. */
export class CollectionQueries {
  constructor(
    private readonly views: CollectionViews,
    private readonly selection: CollectionSelection,
    private readonly method: (selector: string, body: HostMethod) => void,
  ) {}
  private get host() {
    return this.views.host;
  }
  install(): void {
    this.counts();
    this.visible();
    this.chosen();
    this.touches();
  }
  private counts(): void {
    this.method("numberOfSections", (self) => this.views.get(self).counts.length);
    this.method(
      "numberOfItemsInSection:",
      (self, args) => this.views.get(self).counts[args(Argument.First)] ?? 0,
    );
    this.method("layoutAttributesForItemAtIndexPath:", async (self, args) => {
      const layout = this.views.get(self).layout;
      return layout
        ? this.host.send(layout, "layoutAttributesForItemAtIndexPath:", [args(Argument.First)])
        : 0;
    });
    this.method(
      "layoutAttributesForSupplementaryElementOfKind:atIndexPath:",
      async (self, args) => {
        const layout = this.views.get(self).layout;
        return layout
          ? this.host.send(layout, "layoutAttributesForSupplementaryViewOfKind:atIndexPath:", [
              args(Argument.First),
              args(Argument.Second),
            ])
          : 0;
      },
    );
  }
  private visible(): void {
    this.method("cellForItemAtIndexPath:", (self, args) => {
      const path = this.views.path(args(Argument.First));
      return path ? this.views.cellAt(self, path) : 0;
    });
    this.method("indexPathForCell:", (self, args) => {
      const cell = args(Argument.First),
        element = this.views
          .visible(self, ElementCategory.Cell)
          .find((found) => found.view === cell);
      return element ? this.views.created(element.path) : 0;
    });
    this.method("indexPathForSupplementaryView:", (self, args) => {
      const view = args(Argument.First),
        element = this.views
          .visible(self, ElementCategory.Supplementary)
          .find((found) => found.view === view);
      return element ? this.views.created(element.path) : 0;
    });
    this.method("visibleCells", (self) =>
      this.host.array(
        this.views.visible(self, ElementCategory.Cell).map((element) => element.view),
      ),
    );
    this.method("indexPathsForVisibleItems", (self) =>
      this.host.array(
        this.views
          .visible(self, ElementCategory.Cell)
          .map((element) => this.views.created(element.path)),
      ),
    );
    this.method("indexPathForItemAtPoint:", async (self, args) => {
      const path = await this.itemAt(self, [
        floatFromBits(args(Argument.First)),
        floatFromBits(args(Argument.Second)),
      ]);
      return path ? this.views.created(path) : 0;
    });
  }
  /** The item at a point, from the layout so that it also works off screen. */
  private async itemAt(self: number, point: readonly [number, number]): Promise<Path | undefined> {
    const layout = this.views.get(self).layout;
    if (!layout) return undefined;
    const list = objectResult(
      await this.host.send(
        layout,
        "layoutAttributesForElementsInRect:",
        [point[0], point[1], 1, 1].map(floatBits),
      ),
    );
    const found = list
      ? this.host
          .items(list)
          .map((pointer) => this.views.attributes.get(pointer))
          .filter((state) => state.category === ElementCategory.Cell && !state.hidden)
          .sort((left, right) => left.zIndex - right.zIndex)
      : [];
    return found[found.length - 1]?.path;
  }
  private chosen(): void {
    this.method("indexPathsForSelectedItems", (self) =>
      this.host.array(this.views.get(self).selected.map((path) => this.views.created(path))),
    );
    this.method("selectItemAtIndexPath:animated:scrollPosition:", async (self, args) => {
      const path = this.views.path(args(Argument.First));
      await this.selection.select(self, path);
      if (path)
        await this.scrollTo(self, path, args(Argument.Third), Boolean(args(Argument.Second)));
    });
    this.method("deselectItemAtIndexPath:animated:", (self, args) => {
      const path = this.views.path(args(Argument.First));
      return path ? this.selection.remove(self, path) : undefined;
    });
    this.method("scrollToItemAtIndexPath:atScrollPosition:animated:", (self, args) => {
      const path = this.views.path(args(Argument.First));
      return path
        ? this.scrollTo(self, path, args(Argument.Second), Boolean(args(Argument.Third)))
        : undefined;
    });
  }
  private async scrollTo(self: number, path: Path, position: number, animated: boolean) {
    const state = this.views.get(self);
    if (!state.loaded) await this.views.reload(self);
    if (!state.prepared) await this.views.prepare(self);
    const pointer = this.views.paths.create(path);
    try {
      const attributes = objectResult(
        await this.host.send(state.layout, "layoutAttributesForItemAtIndexPath:", [pointer]),
      );
      if (!attributes) return;
      const [left, top] = offsetFor(
          this.views.attributes.get(attributes).frame,
          this.host.view(self).bounds,
          position,
        ),
        [targetX, targetY] = this.views.scrolls.clamp(self, [left, top]),
        target: [number, number] = [targetX + 0, targetY + 0];
      await this.views.scrolls.setOffset(self, target, animated);
    } finally {
      await this.host.release(pointer);
    }
  }
  private touches(): void {
    this.method("touchesBegan:withEvent:", (self, args) =>
      this.selection.began(self, args(Argument.First)),
    );
    this.method("touchesMoved:withEvent:", (self, args) =>
      this.selection.moved(self, args(Argument.First)),
    );
    this.method("touchesEnded:withEvent:", (self, args) =>
      this.selection.ended(self, args(Argument.First)),
    );
    this.method("touchesCancelled:withEvent:", (self) => this.selection.cancelled(self));
  }
}
