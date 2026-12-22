import { FieldCount, PLAYER_UNSET } from "./constants";
import type { HandlerSlot } from "./elements";
import { Profile } from "./profile";

/** A GCController. */
export class Controller {
  playerIndex = PLAYER_UNSET;
  /** Unknown until the first read, so a button held since before then is no press. */
  startHeld: boolean | undefined;
  /** The axes and buttons when the player last did something with them. */
  readonly counted: number[] = [];
  readonly paused: HandlerSlot = { block: 0 };
  /** The newest state of the hardware, as an extended gamepad. */
  readonly values = new Float32Array(FieldCount.Extended);
  /** The state being read, which starts from the last one. */
  readonly next = new Float32Array(FieldCount.Extended);
  /** The profiles, the simpler first; a controller with sticks has both. */
  readonly profiles: readonly Profile[];
  constructor(
    /** The guest object, or 0 once it is gone. */
    public pointer: number,
    readonly kinds: { readonly gamepad: boolean; readonly extended: boolean },
    readonly vendorName?: string,
  ) {
    this.profiles = [
      ...(kinds.gamepad ? [new Profile(false)] : []),
      ...(kinds.extended ? [new Profile(true)] : []),
    ];
    for (const profile of this.profiles) profile.controller = this;
  }
  profile(extended: boolean): Profile | undefined {
    return this.profiles.find((profile) => profile.extended === extended);
  }
}
