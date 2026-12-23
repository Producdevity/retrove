import { floatBits, floatFromBits } from "../../abi/scalars";
import { structureMethod } from "../../uikit/host";
import { BOOL_MASK } from "../constants";
import type { GlkHost } from "../host";
import { FloatCount, readFloats, writeFloats } from "../math/floats";

/** How a property's value crosses the ABI. */
export type PropertyKind =
  | "float"
  | "byte"
  | "word"
  | "vector3"
  | "vector4"
  | "matrix3"
  | "matrix4"
  | "retain"
  | "copy";
export type PropertyValue = number | readonly number[];
export interface PropertySpec {
  readonly name: string;
  readonly kind: PropertyKind;
  readonly initial: PropertyValue;
  /** No setter: the owner fills the value in. */
  readonly readonly?: boolean;
}
const VECTOR_WORDS = {
  vector3: FloatCount.Vector3,
  vector4: FloatCount.Vector4,
  matrix3: FloatCount.Matrix3,
  matrix4: FloatCount.Matrix4,
} as const;

export const scalar = (value: PropertyValue | undefined): number =>
  typeof value === "number" ? value : 0;
export const floats = (value: PropertyValue | undefined): readonly number[] =>
  typeof value === "number" || value === undefined ? [] : value;

/** The values of every instance of one effect-property class. */
export class PropertyStore {
  readonly #objects = new Map<number, Map<string, PropertyValue>>();
  constructor(private readonly specs: readonly PropertySpec[]) {}

  /** The instance's values, filled with the defaults the first time. */
  valuesOf(self: number): Map<string, PropertyValue> {
    let values = this.#objects.get(self);
    if (!values) {
      values = new Map(this.specs.map((spec) => [spec.name, spec.initial]));
      this.#objects.set(self, values);
    }
    return values;
  }
  read(self: number, name: string): PropertyValue | undefined {
    return this.valuesOf(self).get(name);
  }
  write(self: number, name: string, value: PropertyValue): void {
    this.valuesOf(self).set(name, value);
  }
  /** Forgets the instance and returns the objects it held. */
  discard(self: number): number[] {
    const values = this.#objects.get(self);
    this.#objects.delete(self);
    return this.specs
      .filter((spec) => spec.kind === "retain" || spec.kind === "copy")
      .map((spec) => scalar(values?.get(spec.name)))
      .filter(Boolean);
  }
}
const setterName = (name: string): string => `set${name[0]?.toUpperCase() ?? ""}${name.slice(1)}:`;

function installVector(
  host: GlkHost,
  className: string,
  spec: PropertySpec,
  store: PropertyStore,
  words: number,
): void {
  host.structure(
    className,
    false,
    spec.name,
    structureMethod((self, _, out) =>
      writeFloats(host.core.memory, out, floats(store.read(self, spec.name))),
    ),
  );
  if (!spec.readonly)
    host.method(className, false, setterName(spec.name), (self, args) => {
      store.write(self, spec.name, readFloats(args, 0, words));
    });
}
function installObject(
  host: GlkHost,
  className: string,
  spec: PropertySpec,
  store: PropertyStore,
): void {
  host.method(className, false, spec.name, (self) => scalar(store.read(self, spec.name)));
  if (spec.readonly) return;
  host.method(className, false, setterName(spec.name), async (self, args) => {
    const value = args(0);
    if (spec.kind === "retain" && scalar(store.read(self, spec.name)) === value) return;
    const kept = !value
      ? 0
      : spec.kind === "copy"
        ? await host.object(value, "copy")
        : host.retain(value);
    const previous = scalar(store.read(self, spec.name));
    store.write(self, spec.name, kept);
    if (previous) await host.release(previous);
  });
}
/** Registers a getter and setter for every property of `className`. */
export function installProperties(
  host: GlkHost,
  className: string,
  specs: readonly PropertySpec[],
): PropertyStore {
  const store = new PropertyStore(specs);
  for (const spec of specs) {
    switch (spec.kind) {
      case "vector3":
      case "vector4":
      case "matrix3":
      case "matrix4":
        installVector(host, className, spec, store, VECTOR_WORDS[spec.kind]);
        break;
      case "retain":
      case "copy":
        installObject(host, className, spec, store);
        break;
      case "float":
        host.method(className, false, spec.name, (self) =>
          floatBits(scalar(store.read(self, spec.name))),
        );
        if (!spec.readonly)
          host.method(className, false, setterName(spec.name), (self, args) => {
            store.write(self, spec.name, floatFromBits(args(0)));
          });
        break;
      case "byte":
      case "word":
        host.method(className, false, spec.name, (self) => scalar(store.read(self, spec.name)));
        if (!spec.readonly)
          host.method(className, false, setterName(spec.name), (self, args) => {
            store.write(self, spec.name, spec.kind === "byte" ? args(0) & BOOL_MASK : args(0));
          });
        break;
    }
  }
  return store;
}
