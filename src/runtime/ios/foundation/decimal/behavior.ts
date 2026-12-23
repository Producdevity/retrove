import { Argument } from "../../objc/host";
import type { GuestArguments } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import { currentThread } from "../host/current-thread";
import type { FoundationContext } from "../host/types";
import { CalculationError, NO_SCALE, RoundingMode } from "./arithmetic";

export const HANDLER = "NSDecimalNumberHandler";
export const BEHAVIOR_ERROR_SELECTOR = "exceptionDuringOperation:error:leftOperand:rightOperand:";
const HANDLER_FACTORY =
  "decimalNumberHandlerWithRoundingMode:scale:raiseOnExactness:raiseOnOverflow:raiseOnUnderflow:raiseOnDivideByZero:";
const HANDLER_INIT =
  "initWithRoundingMode:scale:raiseOnExactness:raiseOnOverflow:raiseOnUnderflow:raiseOnDivideByZero:";
const SHORT_BITS = 16;
interface HandlerState {
  mode: number;
  scale: number;
  raise: ReadonlySet<number>;
}
const EXCEPTIONS: Readonly<Record<number, [string, string]>> = {
  [CalculationError.LossOfPrecision]: [ExceptionName.DecimalExactness, "loss of precision"],
  [CalculationError.Underflow]: [ExceptionName.DecimalUnderflow, "underflow"],
  [CalculationError.Overflow]: [ExceptionName.DecimalOverflow, "overflow"],
  [CalculationError.DivideByZero]: [ExceptionName.DecimalDivideByZero, "divide by zero"],
};
const raiseFor = (error: number): GuestRaise => {
  const [name, reason] = EXCEPTIONS[error] ?? [ExceptionName.Generic, "calculation error"];
  return new GuestRaise(name, `NSDecimalNumber ${reason}`);
};
export const asScale = (word: number): number => Number(BigInt.asIntN(SHORT_BITS, BigInt(word)));

/** NSDecimalNumberHandler instances and the shared default behavior. */
export class DecimalBehaviors {
  private readonly handlers = new Map<number, HandlerState>();
  private standard = 0;
  /** The default behavior of each thread that chose one. */
  private readonly chosen = new Map<number, number>();
  constructor(private readonly ctx: FoundationContext) {}

  private configure(self: number, args: GuestArguments): number {
    const flag = (index: number) => !!args(index);
    const raise = new Set<number>();
    if (flag(Argument.Third)) raise.add(CalculationError.LossOfPrecision);
    if (flag(Argument.Fourth)) raise.add(CalculationError.Overflow);
    if (flag(Argument.Fifth)) raise.add(CalculationError.Underflow);
    if (flag(Argument.Sixth)) raise.add(CalculationError.DivideByZero);
    this.handlers.set(self, {
      mode: args(Argument.First),
      scale: asScale(args(Argument.Second)),
      raise,
    });
    return self;
  }
  private state(self: number): HandlerState {
    const found = this.handlers.get(self);
    if (!found) throw new GuestRaise(ExceptionName.InvalidArgument, "Uninitialized handler");
    return found;
  }
  private standardHandler(): number {
    if (this.standard) return this.standard;
    const pointer = this.ctx.alloc(this.ctx.h.classPointer(HANDLER));
    this.handlers.set(pointer, {
      mode: RoundingMode.Plain,
      scale: NO_SCALE,
      raise: new Set([
        CalculationError.Overflow,
        CalculationError.Underflow,
        CalculationError.DivideByZero,
      ]),
    });
    return (this.standard = pointer);
  }
  defaultBehavior(): number {
    return this.chosen.get(currentThread(this.ctx)) ?? this.standardHandler();
  }
  async setDefault(behavior: number): Promise<void> {
    await this.choose(currentThread(this.ctx), behavior);
  }
  private async choose(thread: number, behavior: number): Promise<void> {
    const old = this.chosen.get(thread);
    if (behavior) this.chosen.set(thread, this.ctx.retain(behavior));
    else this.chosen.delete(thread);
    if (old) await this.ctx.release(old);
  }
  async rounding(behavior: number): Promise<{ mode: number; scale: number }> {
    const mode = await this.ctx.send(behavior, "roundingMode");
    const scale = await this.ctx.send(behavior, "scale");
    return {
      mode: typeof mode === "number" ? mode : RoundingMode.Plain,
      scale: typeof scale === "number" ? asScale(scale) : NO_SCALE,
    };
  }
  /** The pointer a guest-defined behavior substitutes for a failed operation; 0 yields NaN. */
  async substitute(
    behavior: number,
    operation: string,
    error: number,
    operands: [number, number],
  ): Promise<number> {
    const handler = this.handlers.get(behavior);
    if (handler) {
      if (handler.raise.has(error)) throw raiseFor(error);
      return 0;
    }
    const answer = await this.ctx.send(behavior, BEHAVIOR_ERROR_SELECTOR, [
      this.ctx.selector(operation),
      error,
      ...operands,
    ]);
    return typeof answer === "number" ? answer : 0;
  }
  install(): void {
    const { method, threads } = this.ctx;
    threads?.onExit?.((thread) => this.choose(thread, 0));
    this.ctx.hostClass(HANDLER, "NSObject");
    method(HANDLER, true, "defaultDecimalNumberHandler", () => this.standardHandler());
    method(HANDLER, true, HANDLER_FACTORY, (cls, args) =>
      this.ctx.autorelease(this.configure(this.ctx.alloc(cls), args)),
    );
    method(HANDLER, false, HANDLER_INIT, (self, args) => this.configure(self, args));
    method(HANDLER, false, "roundingMode", (self) => this.state(self).mode);
    method(HANDLER, false, "scale", (self) => this.state(self).scale);
    method(HANDLER, false, BEHAVIOR_ERROR_SELECTOR, (self, args) => {
      const error = args(Argument.Second);
      if (this.state(self).raise.has(error)) throw raiseFor(error);
      return 0;
    });
    method(HANDLER, false, "dealloc", (self) => {
      this.handlers.delete(self);
      this.ctx.destroy(self);
    });
  }
}
