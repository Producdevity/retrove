import { Argument } from "../objc/host";
import { flag, type CdHost } from "./host";
import { replaceHeld } from "./model/copies";

const capitalized = (name: string): string => `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`;
export const setterName = (name: string): string => `set${capitalized(name)}:`;

/** Getters and setters over the host state of one class. */
export class Accessors<State extends object> {
  constructor(
    private readonly host: CdHost,
    private readonly className: string,
    private readonly of: (self: number) => State,
    /** Checks that the object may still change. */
    private readonly guard: (state: State) => void = () => undefined,
  ) {}
  /** A getter, and a setter when `set` is given, for a one-word value. */
  word(
    name: string,
    get: (state: State) => number,
    set?: (state: State, value: number) => void | Promise<void>,
  ): void {
    this.host.method(this.className, false, name, (self) => get(this.of(self)));
    if (!set) return;
    this.host.method(this.className, false, setterName(name), (self, args) => {
      const state = this.of(self);
      this.guard(state);
      return set(state, args(Argument.First));
    });
  }
  /** A BOOL whose getter is `isName` unless told otherwise. */
  flag(
    name: string,
    get: (state: State) => boolean,
    set?: (state: State, value: boolean) => void | Promise<void>,
    getter = `is${capitalized(name)}`,
  ): void {
    this.host.method(this.className, false, getter, (self) => Number(get(this.of(self))));
    if (!set) return;
    this.host.method(this.className, false, setterName(name), (self, args) => {
      const state = this.of(self);
      this.guard(state);
      return set(state, flag(args, Argument.First));
    });
  }
  /** A string kept as text. */
  text(
    name: string,
    get: (state: State) => string | undefined,
    set?: (state: State, value: string | undefined) => void,
  ): void {
    const { host } = this;
    this.word(
      name,
      (state) => host.stringOrNil(get(state)),
      set && ((state, value) => set(state, host.textOrNil(value))),
    );
  }
  /** An object the state retains under `field`. */
  held<Field extends keyof State & string>(
    name: string,
    field: Field,
    slots: (state: State) => Record<Field, number>,
    copies = false,
  ): void {
    const { host } = this;
    this.word(
      name,
      (state) => slots(state)[field],
      async (state, value) => {
        const stored = copies && value ? host.autorelease(await host.object(value, "copy")) : value;
        await replaceHeld(host, slots(state), field, stored);
      },
    );
  }
}
