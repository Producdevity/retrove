import { floatBits, floatFromBits, GeometryField } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult, type Rectangle } from "../host";
import type { LayoutAttributes } from "./attributes";
import type { CollectionHost } from "./host";
import { AFFINE_ORDER, CollectionClass, HALF, IDENTITY_3D, Key } from "./names";

export interface ReusableState {
  identifier: string;
  identifierObject: number;
  content: number;
  background: number;
  selectedBackground: number;
  selected: boolean;
  highlighted: boolean;
}
type CellView = "background" | "selectedBackground";

function readRect(args: (index: number) => number): Rectangle {
  return [
    floatFromBits(args(GeometryField.X)),
    floatFromBits(args(GeometryField.Y)),
    floatFromBits(args(GeometryField.Width)),
    floatFromBits(args(GeometryField.Height)),
  ];
}

/** UICollectionReusableView and UICollectionViewCell. */
export class Reusables {
  readonly states = new Map<number, ReusableState>();
  constructor(
    private readonly host: CollectionHost,
    private readonly attributes: LayoutAttributes,
  ) {}
  get(self: number): ReusableState {
    let state = this.states.get(self);
    if (!state) {
      state = {
        identifier: "",
        identifierObject: 0,
        content: 0,
        background: 0,
        selectedBackground: 0,
        selected: false,
        highlighted: false,
      };
      this.states.set(self, state);
    }
    return state;
  }
  /** Records the reuse identifier given by the collection view or a nib. */
  async setIdentifier(self: number, identifier: number): Promise<void> {
    const state = this.get(self);
    if (state.identifierObject === identifier) return;
    const old = state.identifierObject;
    state.identifierObject = identifier ? this.host.retain(identifier) : 0;
    state.identifier = identifier ? this.host.text(identifier) : "";
    if (old) await this.host.release(old);
  }
  private async setup(self: number, frame: Rectangle | undefined, cell: boolean): Promise<number> {
    if (frame) this.host.setFrame(self, frame);
    if (cell) await this.contentView(self);
    return self;
  }
  async contentView(self: number): Promise<number> {
    const state = this.get(self);
    if (state.content) return state.content;
    const [, , width, height] = this.host.view(self).bounds,
      view = objectResult(
        await this.host.send(
          this.host.alloc(this.host.classNamed("UIView")),
          "initWithFrame:",
          [0, 0, width, height].map(floatBits),
        ),
      );
    state.content = view;
    await this.host.send(self, "addSubview:", [view]);
    this.host.view(self).needsLayout = true;
    return view;
  }
  private async replace(self: number, field: CellView, view: number): Promise<void> {
    const state = this.get(self),
      old = state[field];
    if (old === view) return;
    state[field] = view ? this.host.retain(view) : 0;
    if (old) {
      if (this.host.parent(old) === self) await this.host.send(old, "removeFromSuperview");
      await this.host.release(old);
    }
    if (view) {
      await this.host.send(self, "insertSubview:atIndex:", [view, 0]);
      if (field === "selectedBackground")
        await this.host.send(view, "setHidden:", [Number(!(state.selected || state.highlighted))]);
    }
    this.host.view(self).needsLayout = true;
  }
  /** Shows the selected background while the cell is selected or highlighted. */
  private async mark(self: number, field: "selected" | "highlighted", value: boolean) {
    const state = this.get(self);
    state[field] = value;
    if (state.selectedBackground)
      await this.host.send(state.selectedBackground, "setHidden:", [
        Number(!(state.selected || state.highlighted)),
      ]);
    if (state.background && state.selectedBackground)
      await this.host.send(state.background, "setHidden:", [
        Number(state.selected || state.highlighted),
      ]);
  }
  private async layout(self: number): Promise<void> {
    const state = this.get(self),
      [, , width, height] = this.host.view(self).bounds,
      frame: Rectangle = [0, 0, width, height];
    for (const view of [state.content, state.background, state.selectedBackground])
      if (view && this.host.view(view).frame.some((value, index) => value !== frame[index]))
        this.host.setFrame(view, frame);
  }
  /** Moves the view to the attributes: frame, or centre, bounds and transform when transformed. */
  async apply(self: number, attributes: number): Promise<void> {
    const state = this.attributes.get(attributes),
      identity = state.transform.every((value, index) => value === IDENTITY_3D[index]);
    if (identity) this.host.setFrame(self, [...state.frame]);
    else {
      const [x, y, width, height] = state.frame;
      await this.host.send(self, "setBounds:", [0, 0, width, height].map(floatBits));
      await this.host.send(
        self,
        "setCenter:",
        [x + width / HALF, y + height / HALF].map(floatBits),
      );
      await this.host.send(
        self,
        "setTransform:",
        AFFINE_ORDER.map((index) => floatBits(state.transform[index] ?? 0)),
      );
    }
    await this.host.send(self, "setAlpha:", [floatBits(state.alpha)]);
    await this.host.send(self, "setHidden:", [Number(state.hidden)]);
  }
  install(): void {
    const view = (selector: string, body: HostMethod) =>
        this.host.method(CollectionClass.Reusable, false, selector, body),
      cell = (selector: string, body: HostMethod) =>
        this.host.method(CollectionClass.Cell, false, selector, body);
    for (const [define, cells] of [
      [view, false],
      [cell, true],
    ] as const) {
      define("initWithFrame:", (self, args) => this.setup(self, readRect(args), cells));
      define("init", (self) => this.setup(self, undefined, cells));
      define("initWithCoder:", (self, args) => this.decode(self, args(Argument.First), cells));
    }
    view("reuseIdentifier", (self) => this.get(self).identifierObject);
    view("applyLayoutAttributes:", (self, args) => this.apply(self, args(Argument.First)));
    for (const selector of [
      "prepareForReuse",
      "willTransitionFromLayout:toLayout:",
      "didTransitionFromLayout:toLayout:",
    ])
      view(selector, () => {});
    view("dealloc", async (self) => {
      const state = this.states.get(self);
      this.states.delete(self);
      if (state)
        for (const owned of [
          state.identifierObject,
          state.content,
          state.background,
          state.selectedBackground,
        ])
          if (owned) await this.host.release(owned);
      await this.host.deallocateView(self);
    });
    cell("contentView", (self) => this.contentView(self));
    for (const [getter, field] of [
      ["backgroundView", "background"],
      ["selectedBackgroundView", "selectedBackground"],
    ] as const) {
      cell(getter, (self) => this.get(self)[field]);
      cell(`set${getter[0]?.toUpperCase() ?? ""}${getter.slice(1)}:`, (self, args) =>
        this.replace(self, field, args(Argument.First)),
      );
    }
    for (const [getter, setter, field] of [
      ["isSelected", "setSelected:", "selected"],
      ["isHighlighted", "setHighlighted:", "highlighted"],
    ] as const) {
      cell(getter, (self) => Number(this.get(self)[field]));
      cell(setter, (self, args) => this.mark(self, field, Boolean(args(Argument.First))));
    }
    cell("layoutSubviews", (self) => this.layout(self));
  }
  private async decode(self: number, coder: number, cell: boolean): Promise<number> {
    await this.host.decodeView(self, coder);
    const state = this.get(self),
      has = async (key: string) =>
        Boolean(await this.host.send(coder, "containsValueForKey:", [this.host.string(key)])),
      object = async (key: string) =>
        (await has(key))
          ? objectResult(
              await this.host.send(coder, "decodeObjectForKey:", [this.host.string(key)]),
            )
          : 0;
    const content = await object(Key.Content);
    if (content && cell) {
      state.content = this.host.retain(content);
      if (!this.host.parent(content)) await this.host.send(self, "addSubview:", [content]);
    }
    await this.setIdentifier(self, await object(Key.Reuse));
    if (cell) {
      await this.replace(self, "background", await object(Key.Background));
      await this.replace(self, "selectedBackground", await object(Key.SelectedBackground));
      await this.contentView(self);
    }
    return self;
  }
}
