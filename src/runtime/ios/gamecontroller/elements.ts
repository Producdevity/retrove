/** A block property; the block is a copy the property owns, or 0. */
export interface HandlerSlot {
  block: number;
}
type InputKind = "axis" | "button";
/** How a button of a direction pad reads its axis. */
type Direction = 1 | -1;

/** A GCControllerAxisInput or GCControllerButtonInput. */
export class Input {
  /** The guest object, or 0 while the app has not asked for it. */
  pointer = 0;
  value = 0;
  readonly changed: HandlerSlot = { block: 0 };
  readonly pressedChanged: HandlerSlot = { block: 0 };
  constructor(
    readonly kind: InputKind,
    private readonly field: number,
    readonly pad?: DirectionPad,
    private readonly direction?: Direction,
  ) {}
  get pressed(): boolean {
    return this.kind === "button" && this.value > 0;
  }
  /** Takes the new value; returns what changed, if anything did. */
  update(values: Float32Array): InputChange | undefined {
    const raw = values[this.field] ?? 0,
      value = this.direction ? Math.max(0, raw * this.direction) : raw,
      wasPressed = this.pressed;
    if (value === this.value) return undefined;
    this.value = value;
    return { input: this, value, pressed: this.pressed, toggled: this.pressed !== wasPressed };
  }
}
export interface InputChange {
  readonly input: Input;
  readonly value: number;
  readonly pressed: boolean;
  readonly toggled: boolean;
}
/** A GCControllerDirectionPad: a d-pad or a thumbstick, whose buttons follow its two axes. */
export class DirectionPad {
  readonly kind = "pad";
  pointer = 0;
  readonly changed: HandlerSlot = { block: 0 };
  readonly xAxis: Input;
  readonly yAxis: Input;
  readonly up: Input;
  readonly down: Input;
  readonly left: Input;
  readonly right: Input;
  constructor(field: number) {
    this.xAxis = new Input("axis", field, this);
    this.yAxis = new Input("axis", field + 1, this);
    this.up = new Input("button", field + 1, this, 1);
    this.down = new Input("button", field + 1, this, -1);
    this.left = new Input("button", field, this, -1);
    this.right = new Input("button", field, this, 1);
  }
  get inputs(): readonly Input[] {
    return [this.xAxis, this.yAxis, this.up, this.down, this.left, this.right];
  }
}
export type Element = Input | DirectionPad;
