import type { Segment } from "./paths";

const segments = new WeakMap<Path2D, readonly Segment[]>();

/** Remembers what a path object was made of, which the browser does not tell. */
export function rememberPath(path: Path2D, parts: readonly Segment[]): Path2D {
  segments.set(path, parts);
  return path;
}
export const pathSegments = (path: Path2D): readonly Segment[] | undefined => segments.get(path);
