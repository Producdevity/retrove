import { Argument } from "../objc/host";
import { installAccessors } from "./number-format/accessors";
import { formatNumber } from "./number-format/engine";
import { parseNumber, type Parsed } from "./number-format/parse";
import { newState, type NumberState } from "./number-format/state";
import {
  installNumberFormatterValues,
  type FormatterValues,
  type ValuesHost,
} from "./number-format/values";

export interface NumberFormatterHost extends ValuesHost {
  read(address: number): number;
}
export { formatNumber, parseNumber };
const CLASS = "NSNumberFormatter";
const WORD = Uint32Array.BYTES_PER_ELEMENT;

/** NSNumberFormatter over Intl.NumberFormat, with ICU-style patterns, symbols and rounding. */
export function installNumberFormatter(host: NumberFormatterHost): void {
  host.hostClass(CLASS, "NSObject");
  const states = new Map<number, NumberState>();
  const get = (self: number): NumberState => {
    let state = states.get(self);
    if (!state) {
      state = newState();
      states.set(self, state);
    }
    return state;
  };
  const identifier = (state: NumberState): string => host.localeIdentifier(state.locale);
  host.method(CLASS, false, "init", (self) => {
    get(self);
    return self;
  });
  host.method(CLASS, false, "numberStyle", (self) => get(self).style);
  host.method(CLASS, false, "locale", (self) => get(self).locale || host.currentLocale());
  host.method(CLASS, false, "setLocale:", async (self, args) => {
    const state = get(self),
      previous = state.locale,
      value = args(Argument.First);
    state.locale = value ? host.retain(value) : 0;
    if (previous) await host.release(previous);
  });
  host.method(CLASS, false, "stringFromNumber:", (self, args) => {
    const value = host.numberValue(args(Argument.First));
    const state = get(self);
    return value === undefined ? 0 : host.string(formatNumber(state, value, identifier(state)));
  });
  const values = installNumberFormatterValues(host, async (self) => {
    const state = states.get(self);
    states.delete(self);
    if (state?.locale) await host.release(state.locale);
    host.destroy(self);
  });
  installParsing(host, get, identifier, values);
  host.method(CLASS, true, "localizedStringFromNumber:numberStyle:", (_self, args) => {
    const value = host.numberValue(args(Argument.First));
    if (value === undefined) return 0;
    const state = newState(args(Argument.Second));
    return host.string(formatNumber(state, value, host.localeIdentifier(0)));
  });
  installAccessors(host, get, identifier);
}

function installParsing(
  host: NumberFormatterHost,
  get: (self: number) => NumberState,
  identifier: (state: NumberState) => string,
  values: FormatterValues,
): void {
  const parse = (self: number, source: number, range: number): Parsed | undefined => {
    if (!source) return undefined;
    const start = range ? host.read(range) : 0;
    const text = range
      ? host.text(source).slice(0, start + host.read(range + WORD))
      : host.text(source);
    const state = get(self);
    return parseNumber(state, text, start, identifier(state));
  };
  host.method(CLASS, false, "numberFromString:", (self, args) => {
    const source = args(Argument.First);
    const parsed = parse(self, source, 0);
    return parsed && parsed.consumed === host.text(source).length
      ? values.produce(self, parsed.value)
      : 0;
  });
  host.method(CLASS, false, "getObjectValue:forString:range:error:", async (self, args) => {
    const range = args(Argument.Third);
    const parsed = parse(self, args(Argument.Second), range);
    const value = parsed && (await values.produce(self, parsed.value));
    if (!parsed || !value) return 0;
    if (range) host.write(range + WORD, parsed.consumed);
    if (args(Argument.First)) host.write(args(Argument.First), value);
    return 1;
  });
}
