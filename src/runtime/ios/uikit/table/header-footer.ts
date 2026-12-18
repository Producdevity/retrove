import { floatBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { integerResult, TableClass, type TableHost } from "./host";
import { TableMetric } from "./model";
import { addSubview, classObject } from "./subviews";

const LabelSize = { Title: 17, Detail: 14 } as const;
const GRAY = 0.43;
const TEXT_ALIGNMENT_RIGHT = 2;
const DEFAULT_WIDTH = 320;
const DEFAULT_HEIGHT = 22;
const INSET_COUNT = 2;

interface HeaderFooterState {
  reuse: string;
  reuseString: number;
  content: number;
  textLabel: number;
  detailLabel: number;
  backgroundView: number;
}

/** UITableViewHeaderFooterView: a reusable view for the header or footer of a section. */
export class HeaderFooters {
  readonly states = new Map<number, HeaderFooterState>();
  constructor(private readonly host: TableHost) {}
  get(self: number): HeaderFooterState {
    let state = this.states.get(self);
    if (!state) {
      state = {
        reuse: "",
        reuseString: 0,
        content: 0,
        textLabel: 0,
        detailLabel: 0,
        backgroundView: 0,
      };
      this.states.set(self, state);
    }
    return state;
  }
  /** Records the reuse identifier of a view that a nib created without one. */
  identify(self: number, identifier: number): void {
    const state = this.get(self);
    if (!identifier || state.reuseString) return;
    state.reuseString = this.host.retain(identifier);
    state.reuse = this.host.text(identifier);
  }
  async setup(self: number, identifier: number): Promise<number> {
    this.identify(self, identifier);
    const [, , width] = this.host.view(self).frame;
    if (!width) this.host.setFrame(self, [0, 0, DEFAULT_WIDTH, DEFAULT_HEIGHT]);
    await this.content(self);
    return self;
  }
  async content(self: number): Promise<number> {
    const state = this.get(self);
    if (!state.content) state.content = await addSubview(this.host, self, "UIView");
    return state.content;
  }
  async label(self: number, detail: boolean): Promise<number> {
    const state = this.get(self),
      key = detail ? "detailLabel" : "textLabel";
    if (state[key]) return state[key];
    const label = await addSubview(this.host, await this.content(self), "UILabel");
    state[key] = label;
    await this.host.send(label, "setFont:", [
      await classObject(this.host, "UIFont", "systemFontOfSize:", [
        floatBits(detail ? LabelSize.Detail : LabelSize.Title),
      ]),
    ]);
    await this.host.send(label, "setBackgroundColor:", [
      await classObject(this.host, "UIColor", "clearColor"),
    ]);
    await this.host.send(label, "setTextColor:", [
      await classObject(this.host, "UIColor", "colorWithWhite:alpha:", [
        floatBits(GRAY),
        floatBits(1),
      ]),
    ]);
    if (detail) await this.host.send(label, "setTextAlignment:", [TEXT_ALIGNMENT_RIGHT]);
    this.host.view(self).needsLayout = true;
    return label;
  }
  async setBackground(self: number, view: number): Promise<void> {
    const state = this.get(self),
      old = state.backgroundView;
    if (old === view) return;
    state.backgroundView = view ? this.host.retain(view) : 0;
    if (old) {
      if (this.host.parent(old) === self) await this.host.send(old, "removeFromSuperview");
      await this.host.release(old);
    }
    if (view) await this.host.send(self, "insertSubview:atIndex:", [view, 0]);
    this.host.view(self).needsLayout = true;
  }
  layout(self: number): void {
    const state = this.states.get(self);
    if (!state) return;
    const [, , width, height] = this.host.view(self).bounds,
      inner = Math.max(0, width - TableMetric.SeparatorLeftInset * INSET_COUNT);
    if (state.backgroundView) this.host.setFrame(state.backgroundView, [0, 0, width, height]);
    if (state.content) this.host.setFrame(state.content, [0, 0, width, height]);
    for (const label of [state.textLabel, state.detailLabel])
      if (label) this.host.setFrame(label, [TableMetric.SeparatorLeftInset, 0, inner, height]);
  }
  async destroy(self: number): Promise<void> {
    const state = this.states.get(self);
    this.states.delete(self);
    for (const owned of [state?.reuseString, state?.backgroundView])
      if (owned) await this.host.release(owned);
    await this.host.deallocateView(self);
  }
}

/** UITableViewHeaderFooterView methods. */
export function installHeaderFooterViews(host: TableHost, views: HeaderFooters): void {
  host.hostClass(TableClass.HeaderFooter, "UIView");
  const method = (selector: string, implementation: HostMethod) =>
    host.method(TableClass.HeaderFooter, false, selector, implementation);
  method("initWithReuseIdentifier:", async (self, args) => {
    await views.setup(self, args(Argument.First));
    return self;
  });
  method("initWithCoder:", async (self, args) => {
    await host.decodeView(self, args(Argument.First));
    const key = host.string("UIReuseIdentifier");
    if (await host.send(args(Argument.First), "containsValueForKey:", [key])) {
      const identifier = integerResult(
        await host.send(args(Argument.First), "decodeObjectForKey:", [key]),
      );
      await views.setup(self, identifier);
    } else await views.setup(self, 0);
    return self;
  });
  method("reuseIdentifier", (self) => views.get(self).reuseString);
  method("contentView", (self) => views.content(self));
  method("textLabel", (self) => views.label(self, false));
  method("detailTextLabel", (self) => views.label(self, true));
  method("backgroundView", (self) => views.get(self).backgroundView);
  method("setBackgroundView:", (self, args) => views.setBackground(self, args(Argument.First)));
  method("prepareForReuse", () => {});
  method("layoutSubviews", (self) => views.layout(self));
  method("dealloc", (self) => views.destroy(self));
}
