import { Argument } from "../../objc/host";
import type { GuestArguments } from "../../objc/host";
import { installLocalizedComparisons } from "../text/localized-comparison";
import { rangeOfText } from "../text/replacement";
import {
  capitalized,
  commonPrefixLength,
  compareLocalized,
  compareStandard,
  compareText,
} from "../text/string-compare";
import { validRange } from "../text/string-lines";
import { BYTES_PER_WORD, NOT_FOUND } from "./constants";
import { installStringEncodings } from "./install-string-encodings";
import type { FoundationContext } from "./types";

const STRING = "NSString";
const NIL_ARGUMENT = "NSInvalidArgumentException: nil string argument";
const Compare = { Other: 0, Options: 1, Location: 2, Length: 3, Locale: 4 } as const;

function required(ctx: FoundationContext, pointer: number): string {
  if (!pointer) throw new Error(NIL_ARGUMENT);
  return ctx.text(pointer);
}

function installComparisons(ctx: FoundationContext): void {
  const { method, text } = ctx;
  const localeName = ctx.h.languages()[0];
  const variants: [string, boolean, boolean, boolean][] = [
    ["compare:", false, false, false],
    ["compare:options:", true, false, false],
    ["compare:options:range:", true, true, false],
    ["compare:options:range:locale:", true, true, true],
  ];
  for (const [selector, withOptions, ranged, localized] of variants)
    method(STRING, false, selector, (self, args) => {
      const value = text(self),
        location = ranged ? args(Compare.Location) : 0,
        length = ranged ? args(Compare.Length) : value.length;
      validRange(value, location, length);
      const other = required(ctx, args(Compare.Other)),
        options = withOptions ? args(Compare.Options) : 0,
        part = value.slice(location, location + length);
      return localized && args(Compare.Locale)
        ? compareLocalized(part, other, options, localeName)
        : compareText(part, other, options);
    });
  method(STRING, false, "caseInsensitiveCompare:", (self, args) =>
    compareText(text(self), required(ctx, args(0)), 1),
  );
  method(STRING, false, "localizedStandardCompare:", (self, args) =>
    compareStandard(text(self), required(ctx, args(0)), localeName),
  );
  method(STRING, false, "commonPrefixWithString:options:", (self, args) => {
    const value = text(self);
    return ctx.string(
      value.slice(0, commonPrefixLength(value, required(ctx, args(0)), args(Argument.Second))),
    );
  });
}

function installRangeSearch(ctx: FoundationContext): void {
  const { text, write } = ctx;
  for (const [selector, withOptions, ranged] of [
    ["rangeOfString:", false, false],
    ["rangeOfString:options:", true, false],
    ["rangeOfString:options:range:", true, true],
    ["rangeOfString:options:range:locale:", true, true],
  ] as const) {
    const range = (self: number, args: GuestArguments, destination: number) => {
      const value = text(self),
        location = ranged ? args(Compare.Location) : 0,
        length = ranged ? args(Compare.Length) : value.length;
      const found = rangeOfText(
        value,
        required(ctx, args(0)),
        withOptions ? args(Compare.Options) : 0,
        location,
        length,
      );
      write(destination, found?.location ?? NOT_FOUND);
      write(destination + BYTES_PER_WORD, found?.length ?? 0);
    };
    ctx.structureMethod(STRING, false, selector, Object.assign(range, { stret: true as const }));
  }
}

export function installStringSearch(ctx: FoundationContext): void {
  const { method, text, string } = ctx;
  installStringEncodings(ctx);
  installComparisons(ctx);
  installRangeSearch(ctx);
  method(STRING, false, "substringFromIndex:", (self, args) => {
    const value = text(self);
    validRange(value, args(0), 0);
    return string(value.slice(args(0)));
  });
  method(STRING, false, "substringToIndex:", (self, args) => {
    validRange(text(self), args(0), 0);
    return string(text(self).slice(0, args(0)));
  });
  method(STRING, false, "substringWithRange:", (self, args) => {
    validRange(text(self), args(0), args(1));
    return string(text(self).slice(args(0), args(0) + args(1)));
  });
  method(STRING, false, "uppercaseString", (self) => string(text(self).toUpperCase()));
  method(STRING, false, "lowercaseString", (self) => string(text(self).toLowerCase()));
  method(STRING, false, "capitalizedString", (self) => string(capitalized(text(self))));
  for (const [selector, convert] of [
    [
      "uppercaseStringWithLocale:",
      (value: string, locale?: string) => value.toLocaleUpperCase(locale),
    ],
    [
      "lowercaseStringWithLocale:",
      (value: string, locale?: string) => value.toLocaleLowerCase(locale),
    ],
    ["capitalizedStringWithLocale:", capitalized],
  ] as const)
    method(STRING, false, selector, (self, args) =>
      string(convert(text(self), args(0) ? ctx.h.languages()[0] : undefined)),
    );
  installLocalizedComparisons({ method, text }, ctx.h.languages()[0]);
}
