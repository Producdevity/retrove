import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { pointerFunctionsState, type PointerFunctionsState } from "./pointer-options";

export const POINTER_FUNCTIONS = "NSPointerFunctions";
type FunctionSlot = "hash" | "isEqual" | "size" | "describe" | "relinquish" | "acquire";
const FUNCTION_ACCESSORS: readonly (readonly [string, string, FunctionSlot])[] = [
  ["hashFunction", "setHashFunction:", "hash"],
  ["isEqualFunction", "setIsEqualFunction:", "isEqual"],
  ["sizeFunction", "setSizeFunction:", "size"],
  ["descriptionFunction", "setDescriptionFunction:", "describe"],
  ["relinquishFunction", "setRelinquishFunction:", "relinquish"],
  ["acquireFunction", "setAcquireFunction:", "acquire"],
];
/** NSPointerFunctions objects and the state the pointer collections read from them. */
export class PointerFunctionsRegistry {
  private readonly states = new Map<number, PointerFunctionsState>();
  constructor(private readonly ctx: FoundationContext) {
    ctx.hostClass(POINTER_FUNCTIONS, "NSObject");
    this.install();
  }
  create(options: number): number {
    const pointer = this.ctx.alloc(this.ctx.h.classPointer(POINTER_FUNCTIONS));
    this.states.set(pointer, pointerFunctionsState(options));
    return pointer;
  }
  state(pointer: number): PointerFunctionsState {
    const state = this.states.get(pointer);
    if (!state) throw new Error("Unknown NSPointerFunctions");
    return state;
  }
  /** A new NSPointerFunctions object holding a copy of the state. */
  copyOf(state: PointerFunctionsState): number {
    const pointer = this.create(state.options);
    this.states.set(pointer, { ...state });
    return pointer;
  }
  private install(): void {
    const { method } = this.ctx;
    method(POINTER_FUNCTIONS, true, "pointerFunctionsWithOptions:", (_, args) =>
      this.ctx.autorelease(this.create(args(Argument.First))),
    );
    method(POINTER_FUNCTIONS, false, "initWithOptions:", (self, args) => {
      this.states.set(self, pointerFunctionsState(args(Argument.First)));
      return self;
    });
    method(POINTER_FUNCTIONS, false, "init", (self) => {
      this.states.set(self, pointerFunctionsState(0));
      return self;
    });
    for (const [getter, setter, slot] of FUNCTION_ACCESSORS) {
      method(POINTER_FUNCTIONS, false, getter, (self) => this.state(self)[slot]);
      method(POINTER_FUNCTIONS, false, setter, (self, args) => {
        this.state(self)[slot] = args(Argument.First);
      });
    }
    for (const [getter, setter, slot] of [
      ["usesStrongWriteBarrier", "setUsesStrongWriteBarrier:", "usesStrongWriteBarrier"],
      [
        "usesWeakReadAndWriteBarriers",
        "setUsesWeakReadAndWriteBarriers:",
        "usesWeakReadAndWriteBarriers",
      ],
    ] as const) {
      method(POINTER_FUNCTIONS, false, getter, (self) => Number(this.state(self)[slot]));
      method(POINTER_FUNCTIONS, false, setter, (self, args) => {
        this.state(self)[slot] = Boolean(args(Argument.First));
      });
    }
    for (const selector of ["copy", "copyWithZone:"])
      method(POINTER_FUNCTIONS, false, selector, (self) => this.copyOf(this.state(self)));
    method(POINTER_FUNCTIONS, false, "dealloc", (self) => {
      this.states.delete(self);
      this.ctx.destroy(self);
    });
  }
}
