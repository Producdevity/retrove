import { GeometryField } from "../abi/scalars";
import { objectResult, UIKitClass } from "./host";
import type { ControlHost, Controls } from "./control-host";
import { ControlState } from "./control-actions";
import { buttonLayout, type Insets, inset } from "./button-layout";
import { TextAlignment } from "./text-layout";

const TITLE_PADDING = 12;
const HIGHLIGHTED_BRIGHTNESS = 0.6;
const DISABLED_OPACITY = 0.5;
export interface ButtonHost extends ControlHost {
  adjustImage(pointer: number, brightness: number, opacity: number): void;
  imageSize(pointer: number): [number, number];
  labelSize(pointer: number, width?: number): [number, number];
}
export interface Appearance {
  title: number;
  color: number;
  image: number;
  background: number;
  shadow: number;
}
export type AppearanceField = keyof Appearance;
const EMPTY_APPEARANCE: Appearance = { title: 0, color: 0, image: 0, background: 0, shadow: 0 };
const APPEARANCE_FIELDS: readonly AppearanceField[] = [
  "title",
  "color",
  "image",
  "background",
  "shadow",
];
export type InsetField = "content" | "title" | "image";
export interface ButtonState {
  readonly label: number;
  readonly image: number;
  readonly background: number;
  readonly styles: Map<number, Appearance>;
  readonly insets: Record<InsetField, Insets>;
  kind: number;
  adjustsHighlighted: boolean;
  adjustsDisabled: boolean;
  showsTouch: boolean;
}
export class Buttons {
  private readonly states = new Map<number, Promise<ButtonState>>();
  constructor(
    private readonly host: ButtonHost,
    private readonly controls: Controls,
  ) {}
  get(self: number): Promise<ButtonState> {
    let state = this.states.get(self);
    if (!state) {
      state = this.initialize(self);
      this.states.set(self, state);
    }
    return state;
  }
  private async child(self: number, name: string): Promise<number> {
    const pointer = objectResult(await this.host.send(this.host.classNamed(name), "new"));
    this.host.view(pointer).interactive = false;
    await this.host.send(self, "addSubview:", [pointer]);
    return pointer;
  }
  private async initialize(self: number): Promise<ButtonState> {
    const background = await this.child(self, "UIImageView");
    const image = await this.child(self, "UIImageView");
    const label = await this.child(self, UIKitClass.Label);
    await this.host.send(label, "setTextAlignment:", [TextAlignment.Center]);
    const white = objectResult(await this.host.send(this.host.classNamed("UIColor"), "whiteColor"));
    return {
      label,
      image,
      background,
      kind: 0,
      adjustsHighlighted: true,
      adjustsDisabled: true,
      showsTouch: false,
      insets: { content: [0, 0, 0, 0], title: [0, 0, 0, 0], image: [0, 0, 0, 0] },
      styles: new Map([
        [ControlState.Normal, { ...EMPTY_APPEARANCE, color: this.host.retain(white) }],
      ]),
    };
  }
  appearance(state: ButtonState, field: AppearanceField, flags: number, current: boolean): number {
    const exact = state.styles.get(flags)?.[field];
    if (exact) return exact;
    if (current)
      for (const flag of [ControlState.Disabled, ControlState.Highlighted, ControlState.Selected]) {
        const value = state.styles.get(flag)?.[field];
        if (flags & flag && value) return value;
      }
    return state.styles.get(ControlState.Normal)?.[field] ?? 0;
  }
  async replace(
    self: number,
    field: AppearanceField,
    pointer: number,
    flags: number,
  ): Promise<void> {
    const state = await this.get(self);
    const style = state.styles.get(flags) ?? { ...EMPTY_APPEARANCE };
    const replacement =
      field === "title" && pointer
        ? objectResult(await this.host.send(pointer, "copy"))
        : this.host.retain(pointer);
    const previous = style[field];
    style[field] = replacement;
    state.styles.set(flags, style);
    this.controls.changed(self);
    await this.host.release(previous);
  }
  private async refresh(self: number): Promise<ButtonState> {
    const state = await this.get(self),
      flags = this.controls.flags(self);
    for (const [pointer, field, getter, setter] of [
      [state.label, "title", "text", "setText:"],
      [state.label, "color", "textColor", "setTextColor:"],
      [state.label, "shadow", "shadowColor", "setShadowColor:"],
      [state.image, "image", "image", "setImage:"],
      [state.background, "background", "image", "setImage:"],
    ] as const) {
      const value = this.appearance(state, field, flags, true);
      if (value !== (await this.host.send(pointer, getter)))
        await this.host.send(pointer, setter, [value]);
    }
    for (const [pointer, field] of [
      [state.image, "image"],
      [state.background, "background"],
    ] as const) {
      const disabled =
        Boolean(flags & ControlState.Disabled) &&
        state.adjustsDisabled &&
        !state.styles.get(ControlState.Disabled)?.[field];
      const highlighted =
        !disabled &&
        Boolean(flags & ControlState.Highlighted) &&
        state.adjustsHighlighted &&
        !state.styles.get(ControlState.Highlighted)?.[field];
      this.host.adjustImage(
        pointer,
        highlighted ? HIGHLIGHTED_BRIGHTNESS : 1,
        disabled ? DISABLED_OPACITY : 1,
      );
    }
    return state;
  }
  async layout(self: number): Promise<void> {
    const state = await this.refresh(self);
    const { insets } = state,
      { horizontalAlignment, verticalAlignment } = this.controls.get(self),
      flags = this.controls.flags(self);
    const bounds = this.host.view(self).bounds,
      content = inset(bounds, insets.content),
      image = this.host.imageSize(this.appearance(state, "image", flags, true));
    const titleWidth = Math.max(0, inset(content, insets.title)[GeometryField.Width] - image[0]),
      title = this.appearance(state, "title", flags, true);
    const frames = buttonLayout({
      content,
      image,
      title: title ? this.host.labelSize(state.label, titleWidth) : [0, 0],
      imageInsets: insets.image,
      titleInsets: insets.title,
      horizontal: horizontalAlignment,
      vertical: verticalAlignment,
    });
    this.host.setFrame(state.background, [...bounds]);
    this.host.setFrame(state.image, frames.image);
    this.host.setFrame(state.label, frames.title);
  }
  async size(self: number): Promise<[number, number]> {
    const state = await this.refresh(self),
      flags = this.controls.flags(self);
    const [imageWidth, imageHeight] = this.host.imageSize(
      this.appearance(state, "image", flags, true),
    );
    const [backgroundWidth, backgroundHeight] = this.host.imageSize(
      this.appearance(state, "background", flags, true),
    );
    const title = this.appearance(state, "title", flags, true);
    const [textWidth, textHeight] = title ? this.host.labelSize(state.label) : [0, 0];
    return [
      Math.max(imageWidth + (title ? textWidth + TITLE_PADDING : 0), backgroundWidth),
      Math.max(imageHeight, backgroundHeight, title ? textHeight + TITLE_PADDING : 0),
    ];
  }
  async destroy(self: number): Promise<void> {
    const state = await this.states.get(self);
    this.states.delete(self);
    this.controls.remove(self);
    if (state) {
      for (const style of state.styles.values())
        for (const field of APPEARANCE_FIELDS) await this.host.release(style[field]);
      for (const pointer of [state.label, state.image, state.background])
        await this.host.release(pointer);
    }
    await this.host.deallocateView(self);
  }
}
