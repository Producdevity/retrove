import { Argument, type GuestArguments } from "../../objc/host";
import { flag, float, floatsMethod, pointArgument } from "../../spritekit/host";
import { floatBits } from "../../abi/scalars";
import type { Point } from "../touch/view-data";
import { installFloats, installItems } from "./behavior-bindings";
import { AttachmentBehavior, CollisionBehavior } from "./behaviors";
import { type Dynamics, DynamicsClass } from "./host";
import type { Touch } from "./world";

const { Behavior: BEHAVIOR, Collision, Attachment } = DynamicsClass;
const DELEGATE = "collisionDelegate";
/** UIAttachmentBehaviorType. */
const AttachmentType = { Items: 0, Anchor: 1 } as const;
const POINT_WORDS = 2;
const TRANSFORM_WORDS = 6;

export function installCollisions(dynamics: Dynamics): void {
  const { host } = dynamics;
  installItems(dynamics, Collision, (self) => new CollisionBehavior(self));
  const collision = (self: number) => dynamics.of(self, CollisionBehavior);
  host.method(Collision, false, "collisionMode", (self) => collision(self).mode);
  host.method(Collision, false, "setCollisionMode:", async (self, args) => {
    collision(self).mode = args(Argument.First);
    await dynamics.changed(collision(self));
  });
  host.method(Collision, false, DELEGATE, (self) => collision(self).delegate);
  host.method(Collision, false, "setCollisionDelegate:", (self, args) => {
    collision(self).delegate = args(Argument.First);
  });
  const BOUNDS = "translatesReferenceBoundsIntoBoundary";
  host.method(Collision, false, BOUNDS, (self) => Number(Boolean(collision(self).insets)));
  host.method(Collision, false, "setTranslatesReferenceBoundsIntoBoundary:", async (self, args) => {
    collision(self).insets = flag(args, 0) ? { top: 0, left: 0, bottom: 0, right: 0 } : undefined;
    await dynamics.changed(collision(self));
  });
  host.method(
    Collision,
    false,
    "setTranslatesReferenceBoundsIntoBoundaryWithInsets:",
    async (self, args) => {
      const [top, left] = pointArgument(args),
        [bottom, right] = pointArgument(args, POINT_WORDS);
      collision(self).insets = { top, left, bottom, right };
      await dynamics.changed(collision(self));
    },
  );
  installBoundaries(dynamics, collision);
}

function installBoundaries(
  dynamics: Dynamics,
  collision: (self: number) => CollisionBehavior,
): void {
  const { host } = dynamics;
  const find = async (state: CollisionBehavior, identifier: number): Promise<number> => {
    for (const [index, boundary] of state.boundaries.entries())
      if (await host.send(boundary.identifier, "isEqual:", [identifier])) return index;
    return -1;
  };
  const remove = async (state: CollisionBehavior, from: number, count: number) => {
    for (const { identifier, path } of state.boundaries.splice(from, count)) {
      await host.release(identifier);
      await host.release(path);
    }
  };
  const add = async (self: number, identifier: number, source: number): Promise<void> => {
    if (!identifier || !source) host.invalid("A boundary needs an identifier and a path");
    const state = collision(self),
      old = await find(state, identifier),
      path = await host.object(source, "copy"),
      segments = host.graphics().pathSegments(await host.object(path, "CGPath")) ?? [];
    if (old >= 0) await remove(state, old, 1);
    state.boundaries.push({ identifier: await host.object(identifier, "copy"), path, segments });
    await dynamics.changed(state);
  };
  host.method(Collision, false, "addBoundaryWithIdentifier:forPath:", (self, args) =>
    add(self, args(Argument.First), args(Argument.Second)),
  );
  host.method(
    Collision,
    false,
    "addBoundaryWithIdentifier:fromPoint:toPoint:",
    async (self, args: GuestArguments) => {
      const path = await host.object(host.classNamed("UIBezierPath"), "bezierPath");
      await host.send(path, "moveToPoint:", pointArgument(args, 1).map(floatBits));
      const end = pointArgument(args, 1 + POINT_WORDS);
      await host.send(path, "addLineToPoint:", end.map(floatBits));
      await add(self, args(Argument.First), path);
    },
  );
  host.method(Collision, false, "boundaryWithIdentifier:", async (self, args) => {
    const state = collision(self);
    return state.boundaries[await find(state, args(Argument.First))]?.path ?? 0;
  });
  host.method(Collision, false, "boundaryIdentifiers", (self) => {
    const { boundaries } = collision(self);
    return dynamics.array(boundaries.map(({ identifier }) => identifier));
  });
  host.method(Collision, false, "removeBoundaryWithIdentifier:", async (self, args) => {
    const state = collision(self),
      index = await find(state, args(Argument.First));
    if (index < 0) return;
    await remove(state, index, 1);
    await dynamics.changed(state);
  });
  host.method(Collision, false, "removeAllBoundaries", async (self) => {
    const state = collision(self);
    await remove(state, 0, state.boundaries.length);
    await dynamics.changed(state);
  });
  host.method(Collision, false, "dealloc", async (self) => {
    const state = collision(self);
    await remove(state, 0, state.boundaries.length);
    await host.deallocAs(BEHAVIOR, self);
  });
}

/** Tells a collision's delegate that two items, or an item and a boundary, met or parted. */
export async function tellTouch(
  { host }: Dynamics,
  collision: CollisionBehavior,
  { begins, first, other, point }: Touch,
): Promise<void> {
  const { delegate, pointer } = collision;
  if (!delegate) return;
  const phase = begins ? "beganContactForItem" : "endedContactForItem",
    boundary = "behavior" in other;
  await host.send(
    delegate,
    `collisionBehavior:${phase}:${boundary ? "withBoundaryIdentifier" : "withItem"}:${begins ? "atPoint:" : ""}`,
    [
      pointer,
      first.item,
      boundary ? other.identifier : other.item,
      ...(begins ? point.map(floatBits) : []),
    ],
    true,
  );
}

export function installAttachments(dynamics: Dynamics): void {
  const { host } = dynamics;
  host.hostClass(Attachment, BEHAVIOR);
  const center = async (item: number, [offsetX, offsetY]: Readonly<Point>): Promise<Point> => {
    const [x = 0, y = 0] = await host.floats(item, "center", [], POINT_WORDS),
      [a = 1, b = 0, c = 0, d = 1] = await host.floats(item, "transform", [], TRANSFORM_WORDS);
    return [x + a * offsetX + c * offsetY, y + b * offsetX + d * offsetY];
  };
  const begin = async (self: number, held: [number, Point][], anchor?: Point): Promise<number> => {
    const state = new AttachmentBehavior(
      self,
      held.map(([, offset]) => offset),
      anchor,
    );
    for (const [item] of held) dynamics.addItem(state, item);
    const ends: Point[] = [];
    for (const [item, offset] of held) ends.push(await center(item, offset));
    const [from = [0, 0], to = anchor ?? [0, 0]] = ends;
    state.length = Math.hypot(from[0] - to[0], from[1] - to[1]);
    return dynamics.begin(state);
  };
  const method = (
    selector: string,
    body: (self: number, args: GuestArguments) => Promise<number>,
  ) => host.method(Attachment, false, selector, body);
  method("initWithItem:attachedToAnchor:", (self, args) =>
    begin(self, [[args(Argument.First), [0, 0]]], pointArgument(args, 1)),
  );
  method("initWithItem:offsetFromCenter:attachedToAnchor:", (self, args) =>
    begin(
      self,
      [[args(Argument.First), pointArgument(args, 1)]],
      pointArgument(args, 1 + POINT_WORDS),
    ),
  );
  method("initWithItem:attachedToItem:", (self, args) =>
    begin(self, [
      [args(Argument.First), [0, 0]],
      [args(Argument.Second), [0, 0]],
    ]),
  );
  method("initWithItem:offsetFromCenter:attachedToItem:offsetFromCenter:", (self, args) =>
    begin(self, [
      [args(Argument.First), pointArgument(args, 1)],
      [args(Argument.Fourth), pointArgument(args, Argument.Fifth)],
    ]),
  );
  const attachment = (self: number) => dynamics.of(self, AttachmentBehavior);
  installFloats(dynamics, Attachment, attachment, ["length", "damping", "frequency"]);
  host.method(Attachment, false, "items", (self) => dynamics.array(attachment(self).items));
  host.method(Attachment, false, "attachedBehaviorType", (self) =>
    attachment(self).anchor ? AttachmentType.Anchor : AttachmentType.Items,
  );
  floatsMethod(host, Attachment, false, "anchorPoint", (self) => attachment(self).anchor ?? [0, 0]);
  host.method(Attachment, false, "setAnchorPoint:", async (self, args) => {
    const state = attachment(self);
    if (!state.anchor) return;
    state.anchor = [float(args, 0), float(args, 1)];
    await dynamics.changed(state);
  });
}
