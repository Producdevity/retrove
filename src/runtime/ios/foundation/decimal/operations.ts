import { Argument, type GuestArguments } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { FoundationContext } from "../host/types";
import {
  add,
  compare,
  divide,
  multiply,
  power,
  roundToScale,
  scaleByPowerOf10,
  subtract,
  CalculationError,
  type Outcome,
} from "./arithmetic";
import { DecimalBehaviors, asScale } from "./behavior";
import { MAXIMUM_MANTISSA as MANTISSA_MAXIMUM } from "./arithmetic";
import { writeDecimal } from "./struct";
import { decimal, parseDecimal, type DecimalValue } from "./value";

const DECIMAL = "NSDecimalNumber";

const MAXIMUM_EXPONENT = 127;
type Operation = (left: DecimalValue, right: DecimalValue, mode: number) => Outcome;
const BINARY: readonly [string, Operation][] = [
  ["decimalNumberByAdding:", add],
  ["decimalNumberBySubtracting:", subtract],
  ["decimalNumberByMultiplyingBy:", multiply],
  ["decimalNumberByDividingBy:", divide],
];
const NOT_A_NUMBER = (): Outcome => ({ value: undefined, error: CalculationError.None });

/** NSDecimalNumber arithmetic, comparison and behaviors. */
class DecimalOperations {
  private readonly behaviors: DecimalBehaviors;
  constructor(private readonly ctx: FoundationContext) {
    this.behaviors = new DecimalBehaviors(ctx);
  }
  private get decimals() {
    return this.ctx.late.decimals.get();
  }
  private operand(pointer: number, selector: string): DecimalValue | undefined {
    if (!pointer) throw new GuestRaise(ExceptionName.InvalidArgument, `${selector} operand is nil`);
    if (this.decimals.isDecimal(pointer)) return this.decimals.value(pointer);
    return parseDecimal(this.ctx.h.numberText(pointer));
  }
  /** Rounds per the behavior, then lets the behavior react to a calculation error. */
  private async finish(
    behavior: number,
    operation: string,
    outcome: Outcome,
    operands: [number, number],
    rounding: { mode: number; scale: number },
  ): Promise<number> {
    const { mode, scale } = rounding;
    let { value, error } = outcome;
    if (value) value = roundToScale(value, scale, mode).value;
    if (error !== CalculationError.None) {
      const replacement = await this.behaviors.substitute(behavior, operation, error, operands);
      if (replacement) return replacement;
    }
    return this.decimals.make(value);
  }
  private async binary(
    selector: string,
    run: Operation,
    self: number,
    other: number,
    behaviorArgument: number | undefined,
  ): Promise<number> {
    const behavior = behaviorArgument || this.behaviors.defaultBehavior();
    const { mode, scale } = await this.behaviors.rounding(behavior);
    const left = this.operand(self, selector);
    const right = this.operand(other, selector);
    const outcome = left && right ? run(left, right, mode) : NOT_A_NUMBER();
    return this.finish(behavior, selector, outcome, [self, other], { mode, scale });
  }
  private install(): void {
    const { method } = this.ctx;
    for (const [selector, run] of BINARY) {
      method(DECIMAL, false, selector, (self, args) =>
        this.binary(selector, run, self, args(Argument.First), undefined),
      );
      method(DECIMAL, false, `${selector}withBehavior:`, (self, args) =>
        this.binary(selector, run, self, args(Argument.First), args(Argument.Second)),
      );
    }
    this.installDerived();
    this.installComparison();
  }
  private installDerived(): void {
    const { method } = this.ctx;
    const unary = async (
      selector: string,
      self: number,
      behaviorArgument: number,
      run: (value: DecimalValue, mode: number) => Outcome,
    ): Promise<number> => {
      const behavior = behaviorArgument || this.behaviors.defaultBehavior();
      const { mode, scale } = await this.behaviors.rounding(behavior);
      const value = this.operand(self, selector);
      const outcome = value ? run(value, mode) : NOT_A_NUMBER();
      return this.finish(behavior, selector, outcome, [self, 0], { mode, scale });
    };
    for (const withBehavior of [false, true]) {
      const suffix = withBehavior ? "withBehavior:" : "";
      const behaviorAt = (args: (index: number) => number, index: number) =>
        withBehavior ? args(index) : 0;
      const power10 = "decimalNumberByMultiplyingByPowerOf10:" + suffix;
      method(DECIMAL, false, power10, (self, args) =>
        unary(power10, self, behaviorAt(args, Argument.Second), (value, mode) =>
          scaleByPowerOf10(value, asScale(args(Argument.First)), mode),
        ),
      );
      const raising = "decimalNumberByRaisingToPower:" + suffix;
      method(DECIMAL, false, raising, (self, args) =>
        unary(raising, self, behaviorAt(args, Argument.Second), (value, mode) =>
          power(value, args(Argument.First), mode),
        ),
      );
    }
    method(DECIMAL, false, "decimalNumberByRoundingAccordingToBehavior:", (self, args) =>
      unary("decimalNumberByRoundingAccordingToBehavior:", self, args(Argument.First), (value) => ({
        value,
        error: CalculationError.None,
      })),
    );
    method(DECIMAL, true, "defaultBehavior", () => this.behaviors.defaultBehavior());
    method(DECIMAL, true, "setDefaultBehavior:", (_cls, args) =>
      this.behaviors.setDefault(args(Argument.First)),
    );
    const bound = (negative: boolean) => () =>
      this.decimals.make(
        decimal(negative ? -MANTISSA_MAXIMUM : MANTISSA_MAXIMUM, MAXIMUM_EXPONENT),
      );
    method(DECIMAL, true, "maximumDecimalNumber", bound(false));
    method(DECIMAL, true, "minimumDecimalNumber", bound(true));
  }
  private installComparison(): void {
    const { method, structureMethod, read, write } = this.ctx;
    structureMethod(
      "NSNumber",
      false,
      "decimalValue",
      Object.assign(
        (self: number, _args: GuestArguments, destination: number) =>
          writeDecimal({ read, write }, destination, this.operand(self, "decimalValue")),
        { stret: true as const },
      ),
    );
    method(DECIMAL, false, "compare:", (self, args) => {
      const other = args(Argument.First);
      if (!other) throw new GuestRaise(ExceptionName.InvalidArgument, "compare: operand is nil");
      const left = this.operand(self, "compare:");
      const right = this.operand(other, "compare:");
      return left && right ? compare(left, right) : 1;
    });
    method(DECIMAL, false, "descriptionWithLocale:", (self) =>
      this.ctx.string(this.decimals.text(self) ?? "NaN"),
    );
  }
  setup(): void {
    this.behaviors.install();
    this.install();
  }
}
export function installDecimalOperations(ctx: FoundationContext): void {
  new DecimalOperations(ctx).setup();
}
