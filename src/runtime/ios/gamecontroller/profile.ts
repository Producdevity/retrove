import type { Controller } from "./controller";
import { Field, FieldCount } from "./constants";
import { DirectionPad, Input, type Element, type HandlerSlot, type InputChange } from "./elements";

/** An element of a profile that changed, with the changes of the inputs it consists of. */
export interface ElementChange {
  readonly element: Element;
  readonly inputs: readonly InputChange[];
}
const button = (field: number) => new Input("button", field);
const STANDARD = () =>
  [
    ["dpad", new DirectionPad(Field.DpadX)],
    ["buttonA", button(Field.ButtonA)],
    ["buttonB", button(Field.ButtonB)],
    ["buttonX", button(Field.ButtonX)],
    ["buttonY", button(Field.ButtonY)],
    ["leftShoulder", button(Field.LeftShoulder)],
    ["rightShoulder", button(Field.RightShoulder)],
  ] as const;
const EXTENDED = () =>
  [
    ...STANDARD(),
    ["leftThumbstick", new DirectionPad(Field.LeftStickX)],
    ["rightThumbstick", new DirectionPad(Field.RightStickX)],
    ["leftTrigger", button(Field.LeftTrigger)],
    ["rightTrigger", button(Field.RightTrigger)],
  ] as const;
export const GAMEPAD_ELEMENTS: readonly string[] = STANDARD().map(([name]) => name);
export const EXTENDED_ELEMENTS: readonly string[] = EXTENDED().map(([name]) => name);

/** A GCGamepad or GCExtendedGamepad, live or a snapshot. */
export class Profile {
  /** The guest object, or 0 while the app has not asked for it. */
  pointer = 0;
  controller: Controller | undefined;
  readonly changed: HandlerSlot = { block: 0 };
  readonly values: Float32Array;
  readonly elements: ReadonlyMap<string, Element>;
  constructor(readonly extended: boolean) {
    this.values = new Float32Array(extended ? FieldCount.Extended : FieldCount.Gamepad);
    this.elements = new Map<string, Element>(extended ? EXTENDED() : STANDARD());
  }
  /** Moves every element to `values`, of which a GCGamepad uses the first, and lists the changes. */
  update(values: Float32Array): readonly ElementChange[] {
    this.values.set(values.subarray(0, this.values.length));
    const changes: ElementChange[] = [];
    for (const element of this.elements.values()) {
      const inputs = (element.kind === "pad" ? element.inputs : [element]).flatMap(
        (input) => input.update(this.values) ?? [],
      );
      if (inputs.length) changes.push({ element, inputs });
    }
    return changes;
  }
}
