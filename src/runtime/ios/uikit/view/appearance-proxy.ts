import { WORD_BYTES } from "../../abi/scalars";
import { Argument, type GuestArguments, type HostMethod } from "../../objc/host";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";

const PROXY = "_UIAppearance";
/** The classes that conform to UIAppearance. */
const CUSTOMIZABLE = ["UIView", "UIBarItem"] as const;
/** The receiver and the selector come before an invocation's own arguments. */
const IMPLICIT_ARGUMENTS = 2;
/** What splitting a setter at its colons gives besides its axes: the value's part and the end. */
const VALUE_AND_END = 2;
const LARGEST_ARGUMENT = 64;
const APPLIED = "appearance:applied";
/** Under which name an object remembers that the app set one of its properties itself. */
const ownName = (key: string) => `appearance:own:${key}`;
const SUPERCLASS_OFFSET = WORD_BYTES;
const SETTER = /^set[A-Z]/u;

interface Proxy {
  readonly pointer: number;
  readonly customized: number;
  /** The classes of appearanceWhenContainedIn:, innermost first. */
  readonly containers: readonly number[];
  /** The kept invocations by setter and axes, such as the bar metrics a value is for. */
  readonly customizations: Map<string, number>;
}
const capitalized = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
/** `titleForState:` is set by `setTitle:forState:`, `tintColor` by `setTintColor:`. */
export function setterOf(getter: string): string {
  if (!getter.includes(":")) return `set${capitalized(getter)}:`;
  const parts = /^(.+?)(For|At)([A-Z].*)$/u.exec(getter);
  if (!parts) return `set${capitalized(getter)}`;
  const [, name = "", word = "", rest = ""] = parts;
  return `set${capitalized(name)}:${word.toLowerCase()}${rest}`;
}

/**
 * UIAppearance: a proxy keeps the setters sent to it and sends them to each view of its class when
 * the view enters a window, except where the app set that property on the view itself.
 */
export class Appearances {
  readonly #proxies: Proxy[] = [];
  readonly #tracked = new Set<string>();
  /** Counts the customizations, so a view that enters a window again gets the new ones. */
  #version = 0;
  /** How many objects each thread is customizing, one inside the other. */
  readonly #applying = new Map<number, number>();
  constructor(private readonly ctx: UiContext) {}

  readonly #key = (selector: string, axes: readonly number[]) => [selector, ...axes].join(" ");
  proxy(customized: number, containers: readonly number[]): number {
    const { ctx } = this;
    const same = (proxy: Proxy) =>
      proxy.customized === customized && proxy.containers.join() === containers.join();
    const existing = this.#proxies.find(same);
    if (existing) return existing.pointer;
    const pointer = ctx.alloc(classPointer(ctx.names, PROXY));
    this.#proxies.push({ pointer, customized, containers, customizations: new Map() });
    // Appearance of a class is applied before that of its subclasses and of closer containers.
    const depth = ({ customized: cls }: Proxy) => this.#ancestors(cls).length;
    this.#proxies.sort((a, b) => a.containers.length - b.containers.length || depth(a) - depth(b));
    return pointer;
  }
  #ancestors(cls: number): number[] {
    const found: number[] = [];
    for (let at = cls; at; at = this.ctx.read(at + SUPERCLASS_OFFSET)) found.push(at);
    return found;
  }
  #is(object: number, cls: number): boolean {
    return this.#ancestors(this.ctx.read(object)).includes(cls);
  }
  #proxyAt(pointer: number): Proxy {
    const proxy = this.#proxies.find((candidate) => candidate.pointer === pointer);
    if (!proxy) throw new Error("Unknown appearance proxy.");
    return proxy;
  }
  /** Notes the calls of a customized setter, so a value the app gave an object stays. */
  #track(cls: number, selector: string): void {
    const { ctx } = this,
      className = ctx.nameOfClass(cls),
      name = `${className} ${selector}`;
    if (this.#tracked.has(name)) return;
    const own = ctx.lookup(cls, selector);
    if (!own) return;
    this.#tracked.add(name);
    const axes = Math.max(0, selector.split(":").length - VALUE_AND_END);
    const method: HostMethod = (self, args) => {
      if (!this.#applying.has(ctx.helpers.thread()))
        ctx.stored.set(self, ownName(this.#key(selector, this.#axisWords(args, axes))), 1);
      if (typeof own === "number") return { jump: own };
      if ("stret" in own) throw new Error(`${selector} returns a structure`);
      return own(self, args);
    };
    ctx.method(className, false, selector, method);
  }
  #axisWords(args: GuestArguments, count: number): number[] {
    return Array.from({ length: count }, (_, index) => args(index + 1));
  }
  async #argument(invocation: number, index: number): Promise<number> {
    const { ctx } = this,
      at = ctx.heap.zero(LARGEST_ARGUMENT);
    try {
      await ctx.send(invocation, "getArgument:atIndex:", [at, index]);
      return ctx.read(at);
    } finally {
      ctx.heap.free(at);
    }
  }
  async #record(proxy: Proxy, invocation: number): Promise<void> {
    const { ctx } = this;
    const selector = ctx.selectorName(objectResult(await ctx.send(invocation, "selector")));
    if (!SETTER.test(selector)) return this.#answer(proxy, selector, invocation);
    const count = selector.split(":").length - 1;
    const words: number[] = [];
    for (let index = 0; index < count; index++)
      words.push(await this.#argument(invocation, index + IMPLICIT_ARGUMENTS));
    const axes = words.slice(1);
    await ctx.send(invocation, "retainArguments");
    ctx.retain(invocation);
    const key = this.#key(selector, axes);
    const previous = proxy.customizations.get(key);
    // A new setter goes last, as the order of the calls is the order they are applied in.
    proxy.customizations.delete(key);
    proxy.customizations.set(key, invocation);
    this.#version++;
    this.#track(proxy.customized, selector);
    if (previous) await ctx.releaseFromHost(previous);
  }
  async #answer(proxy: Proxy, getter: string, invocation: number): Promise<void> {
    const { ctx } = this,
      setter = setterOf(getter),
      axes: number[] = [];
    for (let index = 0; index < getter.split(":").length - 1; index++)
      axes.push(await this.#argument(invocation, index + IMPLICIT_ARGUMENTS));
    const found = proxy.customizations.get(this.#key(setter, axes));
    const at = ctx.heap.zero(LARGEST_ARGUMENT);
    try {
      if (found) await ctx.send(found, "getArgument:atIndex:", [at, IMPLICIT_ARGUMENTS]);
      await ctx.send(invocation, "setReturnValue:", [at]);
    } finally {
      ctx.heap.free(at);
    }
  }
  /** What holds an object: its superviews and their view controllers, innermost first. */
  #containers(view: number): number[] {
    const { kit, services } = this.ctx,
      found: number[] = [];
    for (let at = view; at; at = kit.data(at).parent) {
      if (at !== view) found.push(at);
      const tree = services.controllerTree.get();
      for (let owner = kit.data(at).controller ?? 0; owner; owner = tree.parent(owner) ?? 0)
        if (!found.includes(owner)) found.push(owner);
    }
    return found;
  }
  #contained({ containers }: Proxy, inside: readonly number[]): boolean {
    let from = 0;
    return containers.every((cls) => {
      const at = inside.findIndex((holder, index) => index >= from && this.#is(holder, cls));
      from = at + 1;
      return at >= 0;
    });
  }
  /** Customizes `object`, a view or a bar item shown in `bar`. */
  async apply(object: number, bar = 0): Promise<void> {
    if (!this.#version) return;
    const { ctx } = this;
    if (ctx.stored.get(object, APPLIED) === this.#version) return;
    ctx.stored.set(object, APPLIED, this.#version);
    let inside: number[] | undefined;
    const chosen = new Map<string, number>();
    for (const proxy of this.#proxies) {
      if (!this.#is(object, proxy.customized)) continue;
      inside ??= bar ? [bar, ...this.#containers(bar)] : this.#containers(object);
      if (!this.#contained(proxy, inside)) continue;
      for (const [key, invocation] of proxy.customizations)
        if (!ctx.stored.get(object, ownName(key))) chosen.set(key, invocation);
    }
    if (chosen.size) await this.#invoke([...chosen.values()], object);
  }
  async #invoke(invocations: readonly number[], object: number): Promise<void> {
    const { ctx } = this,
      thread = ctx.helpers.thread(),
      depth = this.#applying.get(thread) ?? 0;
    // A setter of the app may replace a customization, which releases its invocation.
    for (const invocation of invocations) ctx.retain(invocation);
    this.#applying.set(thread, depth + 1);
    try {
      for (const invocation of invocations) {
        await ctx.send(invocation, "invokeWithTarget:", [object]);
        // The invocation keeps its target only for the call.
        await ctx.send(invocation, "setTarget:", [0]);
      }
    } finally {
      if (depth) this.#applying.set(thread, depth);
      else this.#applying.delete(thread);
      for (const invocation of invocations) await ctx.releaseFromHost(invocation);
    }
  }
  install(): void {
    const { ctx } = this;
    ctx.hostClass(PROXY, "NSObject");
    for (const name of CUSTOMIZABLE) {
      ctx.method(name, true, "appearance", (self) => this.proxy(self, []));
      ctx.method(name, true, "appearanceWhenContainedIn:", (self, args) => {
        const containers: number[] = [];
        for (let index = 0; args(index); index++) containers.push(args(index));
        return this.proxy(self, containers);
      });
    }
    ctx.method(PROXY, false, "methodSignatureForSelector:", (self, args) =>
      ctx.send(this.#proxyAt(self).customized, "instanceMethodSignatureForSelector:", [
        args(Argument.First),
      ]),
    );
    ctx.method(PROXY, false, "forwardInvocation:", (self, args) =>
      this.#record(this.#proxyAt(self), args(Argument.First)),
    );
  }
}
