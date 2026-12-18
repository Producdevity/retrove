import { Argument, type GuestArguments } from "../../objc/host";
import { ErrorField } from "../errors";
import { ErrorDomain } from "../host/constants";
import type { FoundationContext } from "../host/types";
import { detect } from "./data-detector";
import { compileRegex, matchesIn, type RegexMatch } from "./regular-expression";
import { CheckingType, TextCheckingResults } from "./text-checking-result";

const INVALID_PATTERN_ERROR = 2048;
const MatchingOption = { Anchored: 4 } as const;
export const Search = { Text: 0, Options: 1, Location: 2, Length: 3, Extra: 4 } as const;
const NEVER_MATCHES = /(?!)/dgu;

interface Expression {
  readonly pattern: string;
  readonly options: number;
  readonly regex: RegExp;
  readonly groups: number;
  /** The kinds an NSDataDetector looks for. */
  readonly types?: bigint | undefined;
}

export class RegularExpressions {
  readonly #expressions = new Map<number, Expression>();
  readonly results: TextCheckingResults;
  constructor(readonly ctx: FoundationContext) {
    this.results = new TextCheckingResults(ctx);
  }

  get(self: number): Expression {
    const found = this.#expressions.get(self);
    if (!found) throw new Error("NSRegularExpression is not initialized.");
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
  initializeDetector(self: number, types: bigint): number {
    this.#expressions.set(self, {
      pattern: "",
      options: 0,
      regex: NEVER_MATCHES,
      groups: 0,
      types,
    });
    return self;
  }
  search(self: number, args: GuestArguments): RegexMatch[] {
    const expression = this.get(self),
      text = this.ctx.text(args(Search.Text)),
      location = args(Search.Location),
      length = args(Search.Length);
    if (expression.types === undefined)
      return matchesIn(
        expression.regex,
        text,
        location,
        length,
        Boolean(args(Search.Options) & MatchingOption.Anchored),
      );
    return detect(expression.types, text, location, length).map((found) => ({
      captures: [[found.location, found.length]],
      detection: found.detection,
    }));
  }
  createResult(expression: number, match: RegexMatch): number {
    const { ctx, results } = this;
    const { detection } = match;
    if (!detection)
      return results.create(CheckingType.RegularExpression, match.captures, {
        regularExpression: expression,
      });
    if (detection.type === CheckingType.Link)
      return results.create(detection.type, match.captures, {
        URL: ctx.h.url(new URL(detection.value)),
      });
    return results.create(detection.type, match.captures, {
      phoneNumber: ctx.string(detection.value),
    });
  }
  /** Forgets the expression; the result class releases what its results retained. */
  forget(self: number): void {
    this.#expressions.delete(self);
    this.ctx.destroy(self);
  }
}
