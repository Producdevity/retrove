import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { doubleFromBits } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import { SkClass } from "../constants";
import { Properties, type SkHost } from "../host";
import type { TexturePixels } from "../textures/pixels";

export type TransitionKind =
  | "crossFade"
  | "fade"
  | "push"
  | "moveIn"
  | "reveal"
  | "doorsOpen"
  | "doorsClose"
  | "doorway"
  | "flip"
  | "filter";
export interface Transition {
  readonly kind: TransitionKind;
  readonly duration: number;
  /** An SKTransitionDirection, for the kinds that move. */
  readonly direction: number;
  /** Doors that part sideways, or a flip around the horizontal center line. */
  readonly horizontal: boolean;
  /** What a fade passes through. */
  readonly color: RGBA;
  pausesIncoming: boolean;
  pausesOutgoing: boolean;
  /** The retained CIFilter that mixes the scenes, or nil, and how it does so. */
  readonly filter: number;
  readonly blend: Blend | undefined;
}
/** Mixes the pictures of two scenes; undefined when the filter gives nothing. */
export type Blend = (
  from: TexturePixels,
  to: TexturePixels,
  progress: number,
) => Promise<TexturePixels | undefined>;

const BLACK: Readonly<RGBA> = [0, 0, 0, 1];
const PLAIN = [
  ["crossFadeWithDuration:", "crossFade", false],
  ["fadeWithDuration:", "fade", false],
  ["doorsOpenHorizontalWithDuration:", "doorsOpen", true],
  ["doorsOpenVerticalWithDuration:", "doorsOpen", false],
  ["doorsCloseHorizontalWithDuration:", "doorsClose", true],
  ["doorsCloseVerticalWithDuration:", "doorsClose", false],
  ["doorwayWithDuration:", "doorway", true],
  ["flipHorizontalWithDuration:", "flip", true],
  ["flipVerticalWithDuration:", "flip", false],
] as const;
const DIRECTED = [
  ["pushWithDirection:duration:", "push"],
  ["moveInWithDirection:duration:", "moveIn"],
  ["revealWithDirection:duration:", "reveal"],
] as const;

/** The state behind every SKTransition. */
export class TransitionStore {
  readonly #transitions = new Map<number, Transition>();
  constructor(private readonly host: SkHost) {}

  of(pointer: number): Transition {
    return this.#transitions.get(pointer) ?? this.host.invalid("The object is not an SKTransition");
  }
  /** An autoreleased SKTransition. */
  make(described: Pick<Transition, "kind" | "duration"> & Partial<Transition>): number {
    const { host } = this,
      pointer = host.alloc(host.classNamed(SkClass.Transition));
    this.#transitions.set(pointer, {
      direction: 0,
      horizontal: false,
      color: [...BLACK],
      pausesIncoming: true,
      pausesOutgoing: true,
      filter: 0,
      blend: undefined,
      ...described,
    });
    return host.autorelease(pointer);
  }
  install(): void {
    const { host } = this;
    const create = (
      selector: string,
      describe: (args: GuestArguments) => Pick<Transition, "kind"> & Partial<Transition>,
      durationIndex: number,
    ) =>
      host.method(SkClass.Transition, true, selector, (_, args) => {
        const duration = doubleFromBits(args(durationIndex), args(durationIndex + 1));
        return this.make({ duration, ...describe(args) });
      });
    for (const [selector, kind, horizontal] of PLAIN)
      create(selector, () => ({ kind, horizontal }), 0);
    for (const [selector, kind] of DIRECTED)
      create(selector, (args) => ({ kind, direction: args(0) }), 1);
    create("fadeWithColor:duration:", (args) => ({ kind: "fade", color: host.rgba(args(0)) }), 1);
    const properties = new Properties(host, SkClass.Transition, (self) => this.of(self));
    properties.flag(
      "pausesIncomingScene",
      (transition) => transition.pausesIncoming,
      (transition, pauses) => {
        transition.pausesIncoming = pauses;
      },
    );
    properties.flag(
      "pausesOutgoingScene",
      (transition) => transition.pausesOutgoing,
      (transition, pauses) => {
        transition.pausesOutgoing = pauses;
      },
    );
    host.method(SkClass.Transition, false, "dealloc", async (self) => {
      const filter = this.#transitions.get(self)?.filter;
      this.#transitions.delete(self);
      if (filter) await host.release(filter);
      await host.deallocAs("NSObject", self);
    });
  }
}
