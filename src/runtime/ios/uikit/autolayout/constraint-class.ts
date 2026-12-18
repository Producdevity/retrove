import { floatBits, floatFromBits } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import type { UiContext } from "../touch/context";
import { classPointer } from "../touch/context";
import { Priority } from "./attributes";
import type { AutoLayout } from "./engine";
import { Relation, type RelationValue } from "./lp";
import {
  createConstraint,
  isAttribute,
  validate,
  SUPERVIEW_PLACEHOLDER,
  type Constraint,
} from "./model";
import { visualConstraints } from "./visual";

const CLASS = "NSLayoutConstraint";
const BOOL_MASK = 0xff;
const ConstraintArgument = {
  Item: 0,
  Attribute: 1,
  Relation: 2,
  OtherItem: 3,
  OtherAttribute: 4,
  Multiplier: 5,
  Constant: 6,
} as const;
const FormatArgument = { Format: 0, Options: 1, Metrics: 2, Views: 3 } as const;
const NO_ITEM = 0;

function relationOf(value: number): RelationValue {
  const signed = value | 0;
  if (
    signed === Relation.LessOrEqual ||
    signed === Relation.Equal ||
    signed === Relation.GreaterOrEqual
  )
    return signed;
  throw new GuestRaise(ExceptionName.InvalidArgument, "Invalid layout relation");
}
function attributeOf(value: number): Constraint["firstAttribute"] {
  if (!isAttribute(value))
    throw new GuestRaise(ExceptionName.InvalidArgument, "Invalid layout attribute");
  return value;
}

/** NSLayoutConstraint: the object an app sees for each constraint the layout engine holds. */
export function installConstraintClass(ctx: UiContext, layout: AutoLayout): void {
  const { method, hostClass, alloc, names, autorelease, collections } = ctx;
  hostClass(CLASS, "NSObject");
  const { constraints } = layout;
  const wrap = (constraint: Constraint): number => {
    const pointer = alloc(classPointer(names, CLASS));
    constraints.add(pointer, constraint);
    return pointer;
  };
  const record = (self: number): Constraint => {
    const found = constraints.get(self);
    if (!found) throw new GuestRaise(ExceptionName.InvalidArgument, "Uninitialized constraint");
    return found;
  };
  method(
    CLASS,
    true,
    "constraintWithItem:attribute:relatedBy:toItem:attribute:multiplier:constant:",
    (_, args) => {
      const first = args(ConstraintArgument.Item),
        firstAttribute = attributeOf(args(ConstraintArgument.Attribute)),
        second = args(ConstraintArgument.OtherItem),
        secondAttribute = attributeOf(args(ConstraintArgument.OtherAttribute));
      validate(first, firstAttribute, second, secondAttribute);
      return autorelease(
        wrap(
          createConstraint(
            first,
            firstAttribute,
            relationOf(args(ConstraintArgument.Relation)),
            second,
            secondAttribute,
            floatFromBits(args(ConstraintArgument.Multiplier)),
            floatFromBits(args(ConstraintArgument.Constant)),
          ),
        ),
      );
    },
  );
  method(CLASS, true, "constraintsWithVisualFormat:options:metrics:views:", async (_, args) => {
    const created = await visualConstraints(
      ctx,
      ctx.text(args(FormatArgument.Format)),
      args(FormatArgument.Options),
      args(FormatArgument.Metrics),
      args(FormatArgument.Views),
    );
    return collections.array(created.map(wrap).map(autorelease));
  });
  installAccessors(ctx, layout, record, wrap);
}

function installAccessors(
  ctx: UiContext,
  layout: AutoLayout,
  record: (self: number) => Constraint,
  wrap: (constraint: Constraint) => number,
): void {
  const { method } = ctx;
  const { constraints } = layout;
  const publicItem = (item: number): number => (item === SUPERVIEW_PLACEHOLDER ? NO_ITEM : item);
  const readonly = (getter: string, read: (constraint: Constraint) => number): void =>
    method(CLASS, false, getter, (self) => read(record(self)) >>> 0);
  readonly("firstItem", (constraint) => publicItem(constraint.firstItem));
  readonly("secondItem", (constraint) => publicItem(constraint.secondItem));
  readonly("firstAttribute", (constraint) => constraint.firstAttribute);
  readonly("secondAttribute", (constraint) => constraint.secondAttribute);
  readonly("relation", (constraint) => constraint.relation);
  readonly("multiplier", (constraint) => floatBits(constraint.multiplier));
  readonly("constant", (constraint) => floatBits(constraint.constant));
  readonly("priority", (constraint) => floatBits(constraint.priority));
  readonly("shouldBeArchived", (constraint) => Number(constraint.shouldBeArchived));
  readonly("identifier", (constraint) => constraint.identifier);
  const changed = (constraint: Constraint): void => {
    if (constraint.owner) layout.invalidate(constraint.owner);
  };
  method(CLASS, false, "setConstant:", (self, args) => {
    const constraint = record(self);
    constraint.constant = floatFromBits(args(Argument.First));
    changed(constraint);
  });
  method(CLASS, false, "setPriority:", (self, args) => {
    const constraint = record(self);
    const priority = floatFromBits(args(Argument.First));
    if (
      constraint.owner &&
      constraint.priority < Priority.Required &&
      priority >= Priority.Required
    )
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Priority cannot be changed from non-required to required after installation",
      );
    constraint.priority = priority;
    changed(constraint);
  });
  method(CLASS, false, "setShouldBeArchived:", (self, args) => {
    record(self).shouldBeArchived = Boolean(args(Argument.First) & BOOL_MASK);
  });
  method(CLASS, false, "setIdentifier:", async (self, args) => {
    const constraint = record(self);
    const previous = constraint.identifier;
    const next = args(Argument.First);
    constraint.identifier = next ? objectResult(await ctx.send(next, "copy")) : 0;
    if (previous) await ctx.releaseFromHost(previous);
  });
  method(CLASS, false, "copyWithZone:", (self) =>
    wrap({ ...record(self), owner: 0, identifier: 0 }),
  );
  method(CLASS, false, "dealloc", async (self) => {
    const constraint = constraints.get(self);
    constraints.forget(self);
    if (constraint?.identifier) await ctx.releaseFromHost(constraint.identifier);
    await ctx.deallocObject(self);
  });
}
