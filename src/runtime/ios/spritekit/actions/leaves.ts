import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { ease, LINEAR, type Curve } from "../../uikit/animation/timing-functions";
import { HALF, TimingMode } from "../constants";
import type { NodeState } from "../nodes/node-state";
import { animatedValue, setAnimatedValue } from "./animated-values";
import { Route } from "./path-route";
import type { ActionRunner, Call } from "./runner";
import { Running } from "./running-base";
import type { ActionBody, ActionSpec, Change } from "./spec";

/** Lets sums of frame times such as sixty sixtieths reach a duration they fall just short of. */
const TIME_TOLERANCE = 1e-6;
const FULL_TURN = Math.PI / HALF;
const EASE_HANDLE = 0.42;
const EASE_END_HANDLE = 0.58;
/** The Core Animation curves of the same names. */
const TIMING_CURVES: Readonly<Record<number, Curve>> = {
  [TimingMode.Linear]: LINEAR,
  [TimingMode.EaseIn]: [EASE_HANDLE, 0, 1, 1],
  [TimingMode.EaseOut]: [0, 0, EASE_END_HANDLE, 1],
  [TimingMode.EaseInEaseOut]: [EASE_HANDLE, 0, EASE_END_HANDLE, 1],
};

type Body<Kind extends ActionBody["kind"]> = Extract<ActionBody, { kind: Kind }>;

/** An action that moves something from its start to its end over its duration. */
abstract class Timed extends Running {
  #begun = false;
  protected duration(): number {
    return this.spec.duration;
  }
  protected progress(node: NodeState, runner: ActionRunner): number {
    if (!this.#begun) {
      this.#begun = true;
      this.begin(node, runner);
    }
    const duration = this.duration();
    const ended = this.elapsed >= duration - TIME_TOLERANCE;
    const part = ended ? 1 : Math.max(0, this.elapsed / duration);
    const { timing } = this.spec;
    this.apply(
      node,
      timing === TimingMode.Linear || ended ? part : ease(TIMING_CURVES[timing] ?? LINEAR, part),
      runner,
    );
    return ended ? duration : Infinity;
  }
  /** Reads the state the action starts from. */
  protected begin(_node: NodeState, _runner: ActionRunner): void {}
  protected abstract apply(node: NodeState, ratio: number, runner: ActionRunner): void;
}

class Idle extends Timed {
  readonly #length: number;
  constructor(spec: ActionSpec, { range }: Body<"idle">, clock: number) {
    super(spec, clock);
    this.#length = Math.max(0, spec.duration + (Math.random() - HALF) * range);
  }
  protected override duration(): number {
    return this.#length;
  }
  protected apply(): void {}
}

const wrapped = (angle: number) => angle - FULL_TURN * Math.round(angle / FULL_TURN);
/** The whole distance a change covers from its starting value. */
function distance({ mode, amount }: Change, start: number): number {
  switch (mode) {
    case "by":
      return amount;
    case "times":
      return start * (amount - 1);
    case "to":
      return amount - start;
    case "shortest":
      return wrapped(amount - start);
  }
}
class ChangeValues extends Timed {
  readonly #starts: number[] = [];
  #last = 0;
  constructor(
    spec: ActionSpec,
    private readonly body: Body<"change">,
    clock: number,
  ) {
    super(spec, clock);
  }
  protected override begin(node: NodeState): void {
    for (const { name } of this.body.changes) this.#starts.push(animatedValue(node, name));
  }
  protected apply(node: NodeState, ratio: number): void {
    this.body.changes.forEach((change, index) => {
      const start = this.#starts[index] ?? 0,
        whole = distance(change, start);
      // Relative changes add up with others on the same node; absolute ones decide the value.
      const relative = change.mode === "by" || change.mode === "times";
      setAnimatedValue(
        node,
        change.name,
        relative
          ? animatedValue(node, change.name) + whole * (ratio - this.#last)
          : start + whole * ratio,
      );
    });
    this.#last = ratio;
  }
}

class Colorize extends Timed {
  #color: RGBA = [0, 0, 0, 0];
  #factor = 0;
  constructor(
    spec: ActionSpec,
    private readonly body: Body<"colorize">,
    clock: number,
  ) {
    super(spec, clock);
  }
  protected override begin({ content }: NodeState): void {
    if (content?.kind !== "sprite") return;
    this.#color = [...content.color];
    this.#factor = content.blendFactor;
  }
  protected apply({ content }: NodeState, ratio: number): void {
    if (content?.kind !== "sprite") return;
    const { color, blendFactor } = this.body;
    color?.forEach((value, index) => {
      const start = this.#color[index] ?? 0;
      content.color[index] = start + (value - start) * ratio;
    });
    content.blendFactor = this.#factor + (blendFactor - this.#factor) * ratio;
  }
}

class FollowPath extends Timed {
  readonly #route: Route;
  #x = 0;
  #y = 0;
  constructor(
    spec: ActionSpec,
    private readonly body: Body<"path">,
    clock: number,
  ) {
    super(spec, clock);
    this.#route = new Route(body.segments, body.backwards);
  }
  protected override begin(node: NodeState): void {
    if (!this.body.offset) return;
    this.#x = node.x;
    this.#y = node.y;
  }
  protected apply(node: NodeState, ratio: number): void {
    if (!this.#route.length) return;
    this.#route.seek(ratio);
    node.x = this.#x + this.#route.x;
    node.y = this.#y + this.#route.y;
    if (this.body.orient) node.rotation = this.#route.angle;
  }
}

class AnimateTextures extends Timed {
  #shown = -1;
  #original = 0;
  #restored = false;
  constructor(
    spec: ActionSpec,
    private readonly body: Body<"textures">,
    clock: number,
  ) {
    super(spec, clock);
  }
  protected override begin({ content }: NodeState, runner: ActionRunner): void {
    if (content?.kind !== "sprite" || !this.body.restore || !content.texture) return;
    this.#original = runner.retain(content.texture);
    runner.held.push(this.#original);
  }
  protected apply(node: NodeState, ratio: number, runner: ActionRunner): void {
    const { textures, resize, restore } = this.body;
    if (node.content?.kind !== "sprite" || !textures.length) return;
    const index = Math.min(
      textures.length - 1,
      Math.floor(ratio * textures.length + TIME_TOLERANCE),
    );
    const texture = textures[index] ?? 0;
    if (ratio === 1 && restore) this.#restore(runner);
    else if (index !== this.#shown)
      runner.pending = (environment) => environment.setTexture(node, texture, resize);
    this.#shown = index;
  }
  #restore(runner: ActionRunner): void {
    if (this.#restored) return;
    this.#restored = true;
    const { node } = runner,
      { resize } = this.body,
      texture = this.#original;
    runner.pending = (environment) => environment.setTexture(node, texture, resize);
  }
  override cancel(runner: ActionRunner): void {
    if (this.body.restore && this.#shown >= 0) this.#restore(runner);
  }
}

/** Calls an app's block every frame with the time that has passed. */
class Custom extends Timed {
  #called = -1;
  constructor(
    spec: ActionSpec,
    private readonly body: Body<"custom">,
    clock: number,
  ) {
    super(spec, clock);
  }
  protected apply(node: NodeState, ratio: number, runner: ActionRunner): void {
    const elapsed = ratio * this.spec.duration;
    if (this.#called === elapsed) return;
    this.#called = elapsed;
    runner.pending = (environment) => environment.callCustom(this.body.block, node, elapsed);
  }
}

/** An action that takes no time and does its work with one call. */
class Instant extends Running {
  #called = false;
  constructor(
    spec: ActionSpec,
    clock: number,
    private readonly call: (node: NodeState) => Call,
  ) {
    super(spec, clock);
  }
  protected progress(node: NodeState, runner: ActionRunner): number {
    if (!this.#called) {
      this.#called = true;
      runner.pending = this.call(node);
    }
    return 0;
  }
}

class PlaySound extends Running {
  #length: number | undefined;
  constructor(
    spec: ActionSpec,
    private readonly body: Body<"sound">,
    clock: number,
  ) {
    super(spec, clock);
  }
  protected progress(_node: NodeState, runner: ActionRunner): number {
    if (this.#length === undefined) {
      this.#length = 0;
      runner.pending = async (environment) => {
        const length = await environment.playSound(this.body.file);
        if (this.body.wait) this.#length = length;
      };
    }
    return this.elapsed >= this.#length - TIME_TOLERANCE ? this.#length : Infinity;
  }
}

export function startLeaf(
  spec: ActionSpec,
  body: Exclude<ActionBody, { kind: "sequence" | "group" | "repeat" }>,
  clock: number,
): Running {
  switch (body.kind) {
    case "change":
      return new ChangeValues(spec, body, clock);
    case "idle":
      return new Idle(spec, body, clock);
    case "colorize":
      return new Colorize(spec, body, clock);
    case "path":
      return new FollowPath(spec, body, clock);
    case "textures":
      return new AnimateTextures(spec, body, clock);
    case "custom":
      return new Custom(spec, body, clock);
    case "sound":
      return new PlaySound(spec, body, clock);
    case "texture":
      return new Instant(spec, clock, (node) => async (environment) => {
        if (node.content?.kind === "sprite")
          await environment.setTexture(node, body.texture, body.resize);
      });
    case "block":
      return new Instant(
        spec,
        clock,
        () => (environment) => environment.callBlock(body.block, body.queue),
      );
    case "perform":
      return new Instant(
        spec,
        clock,
        () => (environment) => environment.perform(body.target, body.selector),
      );
    case "remove":
      return new Instant(
        spec,
        clock,
        (node) => (environment) => environment.removeFromParent(node),
      );
    case "child":
      return new Instant(
        spec,
        clock,
        (node) => (environment) =>
          environment.runOnChild(node, body.name, body.action, body.source),
      );
  }
}
