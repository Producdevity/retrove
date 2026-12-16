import { WORD_BYTES } from "../../abi/scalars";
import { Argument, type GuestArguments } from "../../objc/host";
import { visitWithStop } from "../collections/members";
import { ErrorField } from "../errors";
import { ErrorDomain, NOT_FOUND } from "../host/constants";
import type { FoundationContext } from "../host/types";
import {
  compileRegex,
  escapeRegex,
  matchesIn,
  replaceMatches,
  type Capture,
  type RegexMatch,
} from "./regular-expression";

const REGEX = "NSRegularExpression";
const RESULT = "NSTextCheckingResult";
/** NSTextCheckingTypeRegularExpression. */
const REGEX_RESULT_TYPE = 0x400n;
const INVALID_PATTERN_ERROR = 2048;
const MatchingOption = { Anchored: 4 } as const;
const Search = { Text: 0, Options: 1, Location: 2, Length: 3, Extra: 4 } as const;

interface Expression {
  readonly pattern: string;
  readonly options: number;
  readonly regex: RegExp;
  readonly groups: number;
}
interface Result {
  readonly match: RegexMatch;
  readonly expression: number;
}

class RegularExpressions {
  readonly #expressions = new Map<number, Expression>();
  readonly #results = new Map<number, Result>();
  constructor(readonly ctx: FoundationContext) {}

  get(self: number): Expression {
    const found = this.#expressions.get(self);
    if (!found) throw new Error("NSRegularExpression is not initialized.");
    return found;
  }
  result(self: number): Result {
    const found = this.#results.get(self);
    if (!found) throw new Error("NSTextCheckingResult is not initialized.");
    return found;
  }
  initialize(self: number, args: GuestArguments): number {
    const { ctx } = this;
    const pattern = ctx.text(args(Argument.First)),
      options = args(Argument.Second),
      regex = compileRegex(pattern, options);
    if (!regex) {
      const output = args(Argument.Third);
      if (output) {
        const error = ctx.alloc(ctx.h.classPointer("NSError"));
        ctx.write(error + ErrorField.Code, INVALID_PATTERN_ERROR);
        ctx.write(error + ErrorField.Domain, ctx.retain(ctx.string(ErrorDomain.Cocoa)));
        ctx.write(output, ctx.autorelease(error));
      }
      ctx.destroy(self);
      return 0;
    }
    const groups = (new RegExp(`${regex.source}|`, regex.flags).exec("")?.length ?? 1) - 1;
    this.#expressions.set(self, { pattern, options, regex, groups });
    return self;
  }
  search(self: number, args: GuestArguments): RegexMatch[] {
    return matchesIn(
      this.get(self).regex,
      this.ctx.text(args(Search.Text)),
      args(Search.Location),
      args(Search.Length),
      Boolean(args(Search.Options) & MatchingOption.Anchored),
    );
  }
  createResult(expression: number, match: RegexMatch): number {
    const { ctx } = this;
    const pointer = ctx.alloc(ctx.h.classPointer(RESULT));
    this.#results.set(pointer, { match, expression: ctx.retain(expression) });
    return ctx.autorelease(pointer);
  }
  async destroy(self: number): Promise<void> {
    const result = this.#results.get(self);
    this.#results.delete(self);
    this.#expressions.delete(self);
    if (result) await this.ctx.release(result.expression);
    this.ctx.destroy(self);
  }
}

function installResults(ctx: FoundationContext, expressions: RegularExpressions): void {
  const { method } = ctx;
  ctx.hostClass(RESULT, "NSObject");
  for (const [selector, group] of [
    ["range", () => 0],
    ["rangeAtIndex:", (args: GuestArguments) => args(Argument.First)],
  ] as const)
    ctx.structureMethod(
      RESULT,
      false,
      selector,
      Object.assign(
        (self: number, args: GuestArguments, destination: number) => {
          const { captures } = expressions.result(self).match;
          if (group(args) >= captures.length)
            throw new Error("NSTextCheckingResult index outside its ranges");
          writeRange(ctx, destination, captures[group(args)]);
        },
        { stret: true as const },
      ),
    );
  method(RESULT, false, "numberOfRanges", (self) => expressions.result(self).match.captures.length);
  method(RESULT, false, "resultType", () => REGEX_RESULT_TYPE);
  method(RESULT, false, "regularExpression", (self) => expressions.result(self).expression);
  method(RESULT, false, "copy", ctx.retain);
  method(RESULT, false, "dealloc", (self) => expressions.destroy(self));
}
function writeRange(ctx: FoundationContext, destination: number, capture: Capture): void {
  ctx.write(destination, capture?.[0] ?? NOT_FOUND);
  ctx.write(destination + WORD_BYTES, capture?.[1] ?? 0);
}

export function installRegularExpressions(ctx: FoundationContext): void {
  const { method, string, text } = ctx;
  ctx.hostClass(REGEX, "NSObject");
  const expressions = new RegularExpressions(ctx);
  installResults(ctx, expressions);
  method(REGEX, true, "regularExpressionWithPattern:options:error:", (cls, args) => {
    const pointer = expressions.initialize(ctx.alloc(cls), args);
    return pointer ? ctx.autorelease(pointer) : 0;
  });
  method(REGEX, false, "initWithPattern:options:error:", (self, args) =>
    expressions.initialize(self, args),
  );
  method(REGEX, true, "escapedPatternForString:", (_, args) =>
    string(escapeRegex(text(args(Argument.First)))),
  );
  method(REGEX, false, "pattern", (self) => string(expressions.get(self).pattern));
  method(REGEX, false, "options", (self) => expressions.get(self).options);
  method(REGEX, false, "numberOfCaptureGroups", (self) => expressions.get(self).groups);
  method(REGEX, false, "matchesInString:options:range:", (self, args) =>
    ctx.autorelease(
      ctx.array(
        expressions.search(self, args).map((match) => expressions.createResult(self, match)),
      ),
    ),
  );
  method(REGEX, false, "firstMatchInString:options:range:", (self, args) => {
    const [first] = expressions.search(self, args);
    return first ? expressions.createResult(self, first) : 0;
  });
  method(
    REGEX,
    false,
    "numberOfMatchesInString:options:range:",
    (self, args) => expressions.search(self, args).length,
  );
  ctx.structureMethod(
    REGEX,
    false,
    "rangeOfFirstMatchInString:options:range:",
    Object.assign(
      (self: number, args: GuestArguments, destination: number) =>
        writeRange(ctx, destination, expressions.search(self, args)[0]?.captures[0]),
      { stret: true as const },
    ),
  );
  method(REGEX, false, "enumerateMatchesInString:options:range:usingBlock:", (self, args) =>
    visitWithStop(ctx, args(Search.Extra), expressions.search(self, args), (match) => [
      expressions.createResult(self, match),
      0,
    ]),
  );
  method(
    REGEX,
    false,
    "stringByReplacingMatchesInString:options:range:withTemplate:",
    (self, args) =>
      string(
        replaceMatches(
          text(args(Search.Text)),
          expressions.search(self, args),
          text(args(Search.Extra)),
        ),
      ),
  );
  method(REGEX, false, "copy", ctx.retain);
  method(REGEX, false, "dealloc", (self) => expressions.destroy(self));
}
