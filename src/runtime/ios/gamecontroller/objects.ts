import { floatBits } from "../abi/scalars";
import type { ServiceHost } from "../services/host";
import type { Controller } from "./controller";
import { GcClass } from "./constants";
import type { Element, HandlerSlot } from "./elements";
import type { ElementChange, Profile } from "./profile";
import { swapHeld } from "../objc/swap-held";

const ELEMENT_CLASS = {
  axis: GcClass.Axis,
  button: GcClass.Button,
  pad: GcClass.Pad,
} as const;

/** The guest objects of controllers, their profiles and elements, and calls to their handlers. */
export class ControllerObjects {
  readonly controllers = new Map<number, Controller>();
  readonly profiles = new Map<number, Profile>();
  readonly elements = new Map<number, Element>();
  constructor(private readonly host: ServiceHost) {}

  element(element: Element): number {
    if (!element.pointer) {
      element.pointer = this.host.alloc(this.host.classNamed(ELEMENT_CLASS[element.kind]));
      this.elements.set(element.pointer, element);
    }
    return element.pointer;
  }
  profile(profile: Profile): number {
    if (!profile.pointer) {
      const name = profile.extended ? GcClass.Extended : GcClass.Gamepad;
      this.adopt(this.host.alloc(this.host.classNamed(name)), profile);
    }
    return profile.pointer;
  }
  adopt(pointer: number, profile: Profile): Profile {
    profile.pointer = pointer;
    this.profiles.set(pointer, profile);
    return profile;
  }
  async setHandler(slot: HandlerSlot, block: number): Promise<void> {
    const copy = block ? await this.host.copyBlock(block) : 0;
    await swapHeld(slot, "block", copy, (old) => this.host.releaseBlock(old));
  }
  async call({ block }: HandlerSlot, args: number[]): Promise<void> {
    if (!block) return;
    // A handler may replace itself, which must not free the block that runs.
    const running = await this.host.copyBlock(block);
    try {
      await this.host.callBlock(running, args);
    } finally {
      await this.host.releaseBlock(running);
    }
  }
  /** Tells the handlers of an input, then of the pad it is part of, then of the profile. */
  async deliver(profile: Profile, changes: readonly ElementChange[]): Promise<void> {
    for (const { element, inputs } of changes) {
      for (const { input, value, pressed, toggled } of inputs) {
        const args = [input.pointer, floatBits(value)];
        if (input.kind === "button") args.push(Number(pressed));
        await this.call(input.changed, args);
        if (toggled) await this.call(input.pressedChanged, args);
      }
      if (element.kind === "pad")
        await this.call(element.changed, [
          element.pointer,
          floatBits(element.xAxis.value),
          floatBits(element.yAxis.value),
        ]);
      if (profile.changed.block)
        await this.call(profile.changed, [this.profile(profile), this.element(element)]);
    }
  }
  async #release(objects: readonly { readonly pointer: number }[]): Promise<void> {
    for (const { pointer } of objects) if (pointer) await this.host.release(pointer);
  }
  async forgetElement(pointer: number): Promise<void> {
    const element = this.elements.get(pointer);
    this.elements.delete(pointer);
    if (!element) return;
    element.pointer = 0;
    await this.setHandler(element.changed, 0);
    if (element.kind === "pad") await this.#release(element.inputs);
    else await this.setHandler(element.pressedChanged, 0);
  }
  async forgetProfile(pointer: number): Promise<void> {
    const profile = this.profiles.get(pointer);
    this.profiles.delete(pointer);
    if (!profile) return;
    profile.pointer = 0;
    await this.setHandler(profile.changed, 0);
    await this.#release([...profile.elements.values()]);
  }
  async forgetController(pointer: number): Promise<void> {
    const controller = this.controllers.get(pointer);
    this.controllers.delete(pointer);
    if (!controller) return;
    controller.pointer = 0;
    await this.setHandler(controller.paused, 0);
    await this.#release(controller.profiles);
  }
}
