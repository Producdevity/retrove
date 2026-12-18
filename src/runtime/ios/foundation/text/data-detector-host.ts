import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import type { RegularExpressions } from "./regular-expression-store";

const DETECTOR = "NSDataDetector";
const REGEX = "NSRegularExpression";
const WORD_BITS = 32n;
const NO_TYPES = BigInt(0);

export function installDataDetector(ctx: FoundationContext, expressions: RegularExpressions): void {
  const { method } = ctx;
  ctx.hostClass(DETECTOR, REGEX);
  const initialize = (self: number, low: number, high: number): number =>
    expressions.initializeDetector(self, BigInt(low) | (BigInt(high) << WORD_BITS));
  method(DETECTOR, true, "dataDetectorWithTypes:error:", (cls, args) =>
    ctx.autorelease(initialize(ctx.alloc(cls), args(Argument.First), args(Argument.Second))),
  );
  method(DETECTOR, false, "initWithTypes:error:", (self, args) =>
    initialize(self, args(Argument.First), args(Argument.Second)),
  );
  method(DETECTOR, false, "checkingTypes", (self) => expressions.get(self).types ?? NO_TYPES);
}
