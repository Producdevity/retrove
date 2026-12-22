import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { doubleFromBits } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import { SkClass } from "../constants";
import { Properties, type SkHost } from "../host";

export type TransitionKind =
  | "crossFade"
  | "fade"
  | "push"
  | "moveIn"
  | "reveal"
  | "doorsOpen"
  | "doorsClose"
  | "doorway"
  | "flip";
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
}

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
  install(): void {
    const { host } = this;
    const create = (
      selector: string,
      describe: (args: GuestArguments) => Pick<Transition, "kind"> & Partial<Transition>,
      durationIndex: number,
    ) =>
      host.method(SkClass.Transition, true, selector, (_, args) => {
        const pointer = host.alloc(host.classNamed(SkClass.Transition));
        this.#transitions.set(pointer, {
          duration: doubleFromBits(args(durationIndex), args(durationIndex + 1)),
          direction: 0,
          horizontal: false,
          color: [...BLACK],
          pausesIncoming: true,
          pausesOutgoing: true,
          ...describe(args),
        });
        return host.autorelease(pointer);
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
      this.#transitions.delete(self);
      await host.deallocAs("NSObject", self);
    });
  }
}
