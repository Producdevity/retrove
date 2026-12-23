import type { Behavior, CollisionBehavior } from "./behaviors";

/** UICollisionBehaviorMode bits. */
const Mode = { Items: 1, Boundaries: 2 } as const;
const BITS_EACH = 2;
/** Collision masks have 32 bits, and every collision behavior needs two. */
const MOST = 16;
export const itemsBit = (index: number): number => 1 << ((index % MOST) * BITS_EACH);
export const boundariesBit = (index: number): number => itemsBit(index) << 1;

/** What an item belongs to and what it collides with, from the collision behaviors it is in. */
export function filterOf(
  item: number,
  collisions: readonly CollisionBehavior[],
): { category: number; collision: number } {
  let category = 0,
    collision = 0;
  collisions.forEach(({ items, mode }, index) => {
    if (!items.includes(item)) return;
    if (mode & Mode.Items) {
      category |= itemsBit(index);
      collision |= itemsBit(index);
    }
    if (mode & Mode.Boundaries) collision |= boundariesBit(index);
  });
  return { category, collision };
}
/** The behaviors that two items collide in. */
export const sharedBy = (
  first: number,
  second: number,
  collisions: readonly CollisionBehavior[],
): CollisionBehavior[] =>
  collisions.filter(
    ({ items, mode }) => mode & Mode.Items && items.includes(first) && items.includes(second),
  );
export const ofKind = <Kind extends Behavior>(
  behaviors: readonly Behavior[],
  kind: abstract new (...args: never[]) => Kind,
): Kind[] => behaviors.filter((behavior): behavior is Kind => behavior instanceof kind);
