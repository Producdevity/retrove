import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { LINE_FRAGMENT_PADDING } from "../uikit/text-input/constants";
import { exclusionSpans, type Exclusion } from "./exclusions";
import { boxFrom, Class, EMPTY_BOX, type Box, type TextKitHost } from "./host";
import type { Links } from "./links";

/** CGFLOAT_MAX on 32-bit iOS, where CGFloat is a float. */
export const FLOAT_MAX = 3.4028234663852886e38;
/** A side of zero is as long as it needs to be. */
export const UNBOUNDED = 1e7;
export const PROPOSED = "lineFragmentRectForProposedRect:atIndex:writingDirection:remainingRect:";
/** After a rectangle, a character index and a writing direction. */
const REMAINING = 6;
const CHANGED = "textContainerChangedGeometry:";

export interface ContainerState {
  size: [number, number];
  padding: number;
  tracksWidth: boolean;
  tracksHeight: boolean;
  lines: number;
  mode: number;
  /** An NSArray of UIBezierPath, or 0. */
  exclusions: number;
  shapes: readonly Exclusion[];
}
const newContainer = (): ContainerState => ({
  ...{ size: [0, FLOAT_MAX], padding: LINE_FRAGMENT_PADDING, lines: 0, mode: 0 },
  ...{ tracksWidth: false, tracksHeight: false, exclusions: 0, shapes: [] },
});
export const side = (length: number): number =>
  length > 0 ? Math.min(length, UNBOUNDED) : UNBOUNDED;

/** The first room for a line in a proposed rectangle, and what is left to its right. */
export function lineRoom(state: ContainerState, [x, y, width, height]: Box): [Box, Box] {
  const right = Math.min(x + width, side(state.size[0]));
  if (y + height > side(state.size[1]) || right <= x) return [EMPTY_BOX, EMPTY_BOX];
  const [first, next] = exclusionSpans(state.shapes, x, right, y, y + height);
  const box = (span: readonly [number, number] | undefined): Box =>
    span ? [span[0], y, span[1] - span[0], height] : EMPTY_BOX;
  return [box(first), next ? [next[0], y, right - next[0], height] : EMPTY_BOX];
}

/** NSTextContainer: where the lines of a layout manager may go. */
export class Containers {
  readonly #states = new Map<number, ContainerState>();
  constructor(
    private readonly host: TextKitHost,
    private readonly links: Links,
    private readonly shapes: (array: number) => Promise<readonly Exclusion[]>,
  ) {
    host.service.hostClass(Class.Container, "NSObject");
    this.#installGeometry();
    this.#installExclusions();
    this.#installLinks();
  }
  get(self: number): ContainerState {
    let state = this.#states.get(self);
    if (!state) this.#states.set(self, (state = newContainer()));
    return state;
  }
  async #changed(self: number): Promise<void> {
    const manager = this.links.managerOf(self);
    if (manager) await this.host.service.send(manager, CHANGED, [self]);
  }
  #installGeometry(): void {
    const { host } = this;
    host.method(Class.Container, "init", (self) => {
      this.get(self);
      return self;
    });
    host.method(Class.Container, "initWithSize:", (self, args) => {
      this.get(self).size = [
        floatFromBits(args(Argument.First)),
        floatFromBits(args(Argument.Second)),
      ];
      return self;
    });
    host.floats(Class.Container, "size", (self) => this.get(self).size);
    host.method(Class.Container, "setSize:", async (self, args) => {
      const size: [number, number] = [
        floatFromBits(args(Argument.First)),
        floatFromBits(args(Argument.Second)),
      ];
      const state = this.get(self);
      if (state.size.every((value, index) => value === size[index])) return;
      state.size = size;
      await this.#changed(self);
    });
    host.method(Class.Container, "lineFragmentPadding", (self) =>
      floatBits(this.get(self).padding),
    );
    host.method(Class.Container, "setLineFragmentPadding:", async (self, args) => {
      this.get(self).padding = floatFromBits(args(Argument.First));
      await this.#changed(self);
    });
    for (const [getter, setter, key] of [
      ["widthTracksTextView", "setWidthTracksTextView:", "tracksWidth"],
      ["heightTracksTextView", "setHeightTracksTextView:", "tracksHeight"],
    ] as const) {
      host.method(Class.Container, getter, (self) => Number(this.get(self)[key]));
      host.method(Class.Container, setter, (self, args) => {
        this.get(self)[key] = Boolean(args(Argument.First));
      });
    }
    for (const [getter, setter, key] of [
      ["maximumNumberOfLines", "setMaximumNumberOfLines:", "lines"],
      ["lineBreakMode", "setLineBreakMode:", "mode"],
    ] as const) {
      host.method(Class.Container, getter, (self) => this.get(self)[key]);
      host.method(Class.Container, setter, async (self, args) => {
        this.get(self)[key] = args(Argument.First);
        await this.#changed(self);
      });
    }
    // Lines are always horizontal; UIKit's text views never turn them.
    host.method(Class.Container, "layoutOrientation", () => 0);
  }
  #installExclusions(): void {
    const { host } = this,
      { service } = host;
    host.method(
      Class.Container,
      "exclusionPaths",
      (self) => this.get(self).exclusions || service.array([]),
    );
    host.method(Class.Container, "setExclusionPaths:", async (self, args) => {
      const state = this.get(self),
        value = args(Argument.First),
        shapes = value ? await this.shapes(value) : [],
        copy = value ? Number(await service.send(value, "copy")) : 0,
        previous = state.exclusions;
      state.exclusions = copy;
      state.shapes = shapes;
      if (previous) await service.release(previous);
      await this.#changed(self);
    });
    host.floats(Class.Container, PROPOSED, (self, args) => {
      const [room, rest] = lineRoom(this.get(self), boxFrom(args, 0)),
        remaining = args(REMAINING);
      if (remaining) host.storeFloats(remaining, rest);
      return room;
    });
  }
  #installLinks(): void {
    const { host, links } = this,
      { service } = host;
    host.method(Class.Container, "layoutManager", (self) => links.managerOf(self));
    // iOS takes the new manager to hold the container and to take over its text.
    host.method(Class.Container, "replaceLayoutManager:", (self, args) =>
      links.replaceManager(self, args(Argument.First)),
    );
    host.method(Class.Container, "dealloc", async (self) => {
      const state = this.#states.get(self);
      this.#states.delete(self);
      if (state?.exclusions) await service.release(state.exclusions);
      service.destroy(self);
    });
  }
}
