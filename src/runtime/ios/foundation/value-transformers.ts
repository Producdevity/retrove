import { Argument } from "../objc/host";
import { ExceptionName, GuestRaise } from "./exceptions";
import type { FoundationContext } from "./host/types";

const TRANSFORMER = "NSValueTransformer";
const ALLOWS_REVERSE = "allowsReverseTransformation";
const Standard = {
  NegateBoolean: "NSNegateBoolean",
  IsNil: "NSIsNil",
  IsNotNil: "NSIsNotNil",
  Unarchive: "NSUnarchiveFromData",
  KeyedUnarchive: "NSKeyedUnarchiveFromData",
} as const;
export const TransformerSymbols: Readonly<Record<string, string>> = Object.fromEntries(
  Object.values(Standard).map((name) => [`_${name}TransformerName`, name]),
);
interface StandardTransformer {
  name: string;
  className: string;
  outputClass: string;
  reversible: boolean;
  forward: (value: number) => Promise<number>;
  reverse?: (value: number) => Promise<number>;
}

/** The value transformer registry and the transformers Foundation registers by name. */
class ValueTransformers {
  private readonly registry = new Map<string, number>();
  private readonly standard: readonly StandardTransformer[];
  constructor(private readonly ctx: FoundationContext) {
    const bool = (value: boolean) => this.boolean(value);
    const unarchive = (data: number) =>
      data
        ? this.object(
            this.ctx.h.classPointer("NSKeyedUnarchiver"),
            "unarchiveObjectWithData:",
            data,
          )
        : Promise.resolve(0);
    const archive = (value: number) =>
      value
        ? this.object(
            this.ctx.h.classPointer("NSKeyedArchiver"),
            "archivedDataWithRootObject:",
            value,
          )
        : Promise.resolve(0);
    const archived = {
      outputClass: "NSData",
      reversible: true,
      forward: unarchive,
      reverse: archive,
    };
    this.standard = [
      {
        name: Standard.NegateBoolean,
        className: "_NSNegateBooleanTransformer",
        outputClass: "NSNumber",
        reversible: true,
        forward: (value) => this.negate(value),
        reverse: (value) => this.negate(value),
      },
      {
        name: Standard.IsNil,
        className: "_NSIsNilTransformer",
        outputClass: "NSNumber",
        reversible: false,
        forward: (value) => bool(!value),
      },
      {
        name: Standard.IsNotNil,
        className: "_NSIsNotNilTransformer",
        outputClass: "NSNumber",
        reversible: false,
        forward: (value) => bool(!!value),
      },
      { name: Standard.Unarchive, className: "_NSUnarchiveFromDataTransformer", ...archived },
      {
        name: Standard.KeyedUnarchive,
        className: "_NSKeyedUnarchiveFromDataTransformer",
        ...archived,
      },
    ];
  }
  private async object(target: number, selector: string, argument?: number): Promise<number> {
    const result = await this.ctx.send(target, selector, argument === undefined ? [] : [argument]);
    return typeof result === "number" ? result : 0;
  }
  private async boolean(value: boolean): Promise<number> {
    return this.object(this.ctx.h.classPointer("NSNumber"), "numberWithBool:", value ? 1 : 0);
  }
  private async negate(value: number): Promise<number> {
    if (!value) return 0;
    const flag = await this.ctx.send(value, "boolValue");
    return this.boolean(!flag);
  }
  private async lookup(name: string): Promise<number> {
    const found = this.registry.get(name);
    if (found) return found;
    const builtin = this.standard.find((item) => item.name === name);
    if (!builtin) return 0;
    const instance = this.ctx.alloc(this.ctx.h.classPointer(builtin.className));
    this.registry.set(name, instance);
    return instance;
  }
  private async register(value: number, name: string): Promise<void> {
    const old = this.registry.get(name);
    if (value) this.registry.set(name, this.ctx.retain(value));
    else this.registry.delete(name);
    if (old && old !== value) await this.ctx.release(old);
  }
  private installBase(): void {
    const { method } = this.ctx;
    this.ctx.hostClass(TRANSFORMER, "NSObject");
    method(TRANSFORMER, true, "valueTransformerForName:", (_cls, args) => {
      const name = args(Argument.First);
      if (!name) throw new GuestRaise(ExceptionName.InvalidArgument, "Transformer name is nil");
      return this.lookup(this.ctx.text(name));
    });
    method(TRANSFORMER, true, "setValueTransformer:forName:", (_cls, args) =>
      this.register(args(Argument.First), this.ctx.text(args(Argument.Second))),
    );
    method(TRANSFORMER, true, "valueTransformerNames", () => {
      const names = new Set([...this.standard.map((item) => item.name), ...this.registry.keys()]);
      return this.ctx.autorelease(this.ctx.array([...names].map((name) => this.ctx.string(name))));
    });
    method(TRANSFORMER, true, "transformedValueClass", () => this.ctx.h.classPointer("NSObject"));
    method(TRANSFORMER, true, ALLOWS_REVERSE, () => 1);
    method(TRANSFORMER, false, "transformedValue:", (_self, args) => args(Argument.First));
    method(TRANSFORMER, false, "reverseTransformedValue:", async (self, args) => {
      const cls = await this.object(self, "class");
      const allowed = await this.ctx.send(cls, ALLOWS_REVERSE);
      if (!allowed)
        throw new GuestRaise(ExceptionName.InvalidArgument, "Reverse transformation not supported");
      return this.ctx.send(self, "transformedValue:", [args(Argument.First)]);
    });
  }
  private installStandard(): void {
    const { method } = this.ctx;
    for (const item of this.standard) {
      this.ctx.hostClass(item.className, TRANSFORMER);
      method(item.className, true, "transformedValueClass", () =>
        this.ctx.h.classPointer(item.outputClass),
      );
      method(item.className, true, ALLOWS_REVERSE, () => (item.reversible ? 1 : 0));
      method(item.className, false, "transformedValue:", (_self, args) =>
        item.forward(args(Argument.First)),
      );
      const reverse = item.reverse;
      if (reverse)
        method(item.className, false, "reverseTransformedValue:", (_self, args) =>
          reverse(args(Argument.First)),
        );
    }
  }
  install(): void {
    this.installBase();
    this.installStandard();
  }
}
export function installValueTransformers(ctx: FoundationContext): void {
  new ValueTransformers(ctx).install();
}
