import { floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import type { UiContext } from "../touch/context";
import { Attribute, Priority } from "./attributes";
import { Relation } from "./lp";
import { createConstraint, isAttribute, validate } from "./model";
import type { Constraints } from "./model";

const CLASS = "NSLayoutConstraint";
const DEFAULT_MULTIPLIER = 1;

class Coder {
  constructor(
    private readonly ctx: UiContext,
    private readonly coder: number,
  ) {}
  async has(key: string): Promise<boolean> {
    return Boolean(await this.ctx.send(this.coder, "containsValueForKey:", [this.ctx.string(key)]));
  }
  async number(selector: string, key: string, fallback: number): Promise<number> {
    if (!(await this.has(key))) return fallback;
    const value = objectResult(await this.ctx.send(this.coder, selector, [this.ctx.string(key)]));
    return selector === "decodeFloatForKey:" ? floatFromBits(value) : value | 0;
  }
  async object(key: string): Promise<number> {
    return objectResult(
      await this.ctx.send(this.coder, "decodeObjectForKey:", [this.ctx.string(key)]),
    );
  }
  async bool(key: string): Promise<boolean> {
    return (await this.number("decodeIntegerForKey:", key, 0)) !== 0;
  }
}

/** Interface Builder omits every NSLayoutConstraint key that has its default value. */
export function installConstraintCoding(ctx: UiContext, constraints: Constraints): void {
  ctx.method(CLASS, false, "initWithCoder:", async (self, args) => {
    const coder = new Coder(ctx, args(Argument.First));
    const first = await coder.object("NSFirstItem"),
      second = await coder.object("NSSecondItem");
    const firstAttribute = await coder.number("decodeIntegerForKey:", "NSFirstAttribute", 0),
      secondAttribute = await coder.number("decodeIntegerForKey:", "NSSecondAttribute", 0),
      relation = await coder.number("decodeIntegerForKey:", "NSRelation", Relation.Equal);
    if (
      !isAttribute(firstAttribute) ||
      !isAttribute(secondAttribute) ||
      (relation !== Relation.Equal &&
        relation !== Relation.LessOrEqual &&
        relation !== Relation.GreaterOrEqual)
    )
      throw new Error("Unsupported NSLayoutConstraint archive.");
    validate(first, firstAttribute, second, second ? secondAttribute : Attribute.None);
    const constraint = createConstraint(
      first,
      firstAttribute,
      relation,
      second,
      secondAttribute,
      await coder.number("decodeFloatForKey:", "NSMultiplier", DEFAULT_MULTIPLIER),
      await coder.number("decodeFloatForKey:", "NSConstant", 0),
      await coder.number("decodeFloatForKey:", "NSPriority", Priority.Required),
    );
    constraint.shouldBeArchived = await coder.bool("NSShouldBeArchived");
    const identifier = await coder.object("NSLayoutIdentifier");
    if (identifier) constraint.identifier = ctx.retain(identifier);
    constraints.add(self, constraint);
    return self;
  });
}
