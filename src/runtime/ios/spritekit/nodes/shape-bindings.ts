import { SkClass } from "../constants";
import { Properties, type SkHost } from "../host";
import { contentOf, type ShapeContent } from "./node-state";
import type { NodeStore } from "./store";

const CLASS = SkClass.Shape;

/** SKShapeNode. */
export function installShapes(host: SkHost, store: NodeStore): void {
  const shapeOf = (self: number) => contentOf(store.of(self), "shape");
  const properties = new Properties<ShapeContent>(host, CLASS, shapeOf);
  properties.method("path", (self) => shapeOf(self).path);
  properties.method("setPath:", async (self, args) => {
    const shape = shapeOf(self),
      graphics = host.graphics(),
      previous = shape.path;
    const segments = args(0) ? graphics.pathSegments(args(0)) : [];
    if (!segments) return host.invalid("setPath: needs a CGPath");
    shape.segments = [...segments];
    shape.path = args(0) ? graphics.createPath(segments) : 0;
    shape.version++;
    if (previous) await graphics.release(previous);
    return undefined;
  });
  for (const [name, field] of [
    ["fillColor", "fill"],
    ["strokeColor", "stroke"],
  ] as const)
    properties.color(
      name,
      (shape) => shape[field],
      (shape, color) => {
        shape[field] = color;
        shape.version++;
      },
    );
  for (const name of ["lineWidth", "glowWidth"] as const)
    properties.float(
      name,
      (shape) => shape[name],
      (shape, width) => {
        shape[name] = width;
        shape.version++;
      },
    );
  properties.flag(
    "antialiased",
    (shape) => shape.antialiased,
    (shape, antialiased) => {
      shape.antialiased = antialiased;
      shape.version++;
    },
    "isAntialiased",
  );
  properties.integer(
    "blendMode",
    (shape) => shape.blendMode,
    (shape, mode) => {
      shape.blendMode = mode;
    },
  );
}
