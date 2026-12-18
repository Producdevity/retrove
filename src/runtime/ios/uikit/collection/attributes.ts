import type { IndexPaths } from "../../foundation/index-paths";
import { floatBits, floatFromBits, GeometryField, WORD_BYTES } from "../../abi/scalars";
import { Argument, type GuestArguments, type HostMethod } from "../../objc/host";
import { structureMethod, type Rectangle } from "../host";
import type { CollectionHost } from "./host";
import {
  AFFINE_ORDER,
  AFFINE_WORDS,
  CollectionClass,
  ElementCategory,
  HALF,
  IDENTITY_3D,
  RECT_WORDS,
  SIZE_WORDS,
  TRANSFORM_WORDS,
} from "./names";

export type Path = readonly [section: number, item: number];
export interface AttributeState {
  path: Path;
  /** The index path object returned by indexPath, owned by the attributes. */
  pathObject: number;
  category: number;
  kind: string;
  kindObject: number;
  frame: Rectangle;
  alpha: number;
  zIndex: number;
  hidden: boolean;
  transform: number[];
}
export interface AttributeSpec {
  path: Path;
  category: number;
  kind?: string;
  kindObject?: number;
}

function readWords(args: GuestArguments, count: number): number[] {
  return Array.from({ length: count }, (_, index) => floatFromBits(args(index + Argument.First)));
}

/** UICollectionViewLayoutAttributes state and methods. */
export class LayoutAttributes {
  readonly states = new Map<number, AttributeState>();
  constructor(
    private readonly host: CollectionHost,
    private readonly paths: IndexPaths,
  ) {}
  get(self: number): AttributeState {
    let state = this.states.get(self);
    if (!state) {
      state = {
        path: [0, 0],
        pathObject: 0,
        category: ElementCategory.Cell,
        kind: "",
        kindObject: 0,
        frame: [0, 0, 0, 0],
        alpha: 1,
        zIndex: 0,
        hidden: false,
        transform: [...IDENTITY_3D],
      };
      this.states.set(self, state);
    }
    return state;
  }
  /** Fills attributes of a new instance with a retained index path and kind. */
  async configure(self: number, spec: AttributeSpec): Promise<number> {
    const state = this.get(self);
    state.category = spec.category;
    state.kind = spec.kind ?? "";
    state.kindObject = spec.kindObject ? this.host.retain(spec.kindObject) : 0;
    await this.assign(state, spec.path);
    return self;
  }
  private async assign(state: AttributeState, path: Path): Promise<void> {
    state.path = path;
    const old = state.pathObject;
    state.pathObject = this.paths.create(path);
    if (old) await this.host.release(old);
  }
  async create(klass: number, spec: AttributeSpec): Promise<number> {
    return this.host.autorelease(await this.configure(this.host.alloc(klass), spec));
  }
  private method(className: string, selector: string, body: HostMethod) {
    this.host.method(className, false, selector, body);
  }
  private rectangle(selector: string, read: (state: AttributeState) => readonly number[]): void {
    this.host.structure(
      CollectionClass.Attributes,
      false,
      selector,
      structureMethod((self, _args, out) => {
        read(this.get(self)).forEach((value, index) =>
          this.host.write(out + index * WORD_BYTES, floatBits(value)),
        );
      }),
    );
  }
  install(): void {
    const klass = CollectionClass.Attributes,
      method = (selector: string, body: HostMethod) =>
        this.host.method(klass, true, selector, body);
    method("layoutAttributesForCellWithIndexPath:", (self, args) =>
      this.create(self, {
        path: this.pathOf(args(Argument.First)),
        category: ElementCategory.Cell,
      }),
    );
    method("layoutAttributesForSupplementaryViewOfKind:withIndexPath:", (self, args) =>
      this.create(self, {
        path: this.pathOf(args(Argument.Second)),
        category: ElementCategory.Supplementary,
        kind: this.host.text(args(Argument.First)),
        kindObject: args(Argument.First),
      }),
    );
    method("layoutAttributesForDecorationViewOfKind:withIndexPath:", (self, args) =>
      this.create(self, {
        path: this.pathOf(args(Argument.Second)),
        category: ElementCategory.Decoration,
        kind: this.host.text(args(Argument.First)),
        kindObject: args(Argument.First),
      }),
    );
    this.accessors();
    this.geometry();
    this.lifecycle();
  }
  pathOf(pointer: number): Path {
    const [section = 0, item = 0] = this.paths.indexes(pointer) ?? [];
    return [section, item];
  }
  private accessors(): void {
    this.method(CollectionClass.Attributes, "indexPath", (self) => this.get(self).pathObject);
    this.method(CollectionClass.Attributes, "setIndexPath:", (self, args) =>
      this.assign(this.get(self), this.pathOf(args(Argument.First))),
    );
    this.method(
      CollectionClass.Attributes,
      "representedElementCategory",
      (self) => this.get(self).category,
    );
    this.method(
      CollectionClass.Attributes,
      "representedElementKind",
      (self) => this.get(self).kindObject,
    );
    this.method(CollectionClass.Attributes, "alpha", (self) => floatBits(this.get(self).alpha));
    this.method(CollectionClass.Attributes, "setAlpha:", (self, args) => {
      this.get(self).alpha = floatFromBits(args(Argument.First));
    });
    this.method(CollectionClass.Attributes, "zIndex", (self) => this.get(self).zIndex);
    this.method(CollectionClass.Attributes, "setZIndex:", (self, args) => {
      this.get(self).zIndex = args(Argument.First) | 0;
    });
    this.method(CollectionClass.Attributes, "isHidden", (self) => Number(this.get(self).hidden));
    this.method(CollectionClass.Attributes, "setHidden:", (self, args) => {
      this.get(self).hidden = Boolean(args(Argument.First));
    });
  }
  private geometry(): void {
    const klass = CollectionClass.Attributes,
      centre = (state: AttributeState): [number, number] => [
        (state.frame[GeometryField.X] ?? 0) + (state.frame[GeometryField.Width] ?? 0) / HALF,
        (state.frame[GeometryField.Y] ?? 0) + (state.frame[GeometryField.Height] ?? 0) / HALF,
      ];
    const resize = (state: AttributeState, width: number, height: number) => {
      const [x, y] = centre(state);
      state.frame = [x - width / HALF, y - height / HALF, width, height];
    };
    this.rectangle("frame", (state) => state.frame);
    this.rectangle("bounds", (state) => [
      0,
      0,
      state.frame[GeometryField.Width] ?? 0,
      state.frame[GeometryField.Height] ?? 0,
    ]);
    this.rectangle("center", centre);
    this.rectangle("size", (state) => [
      state.frame[GeometryField.Width] ?? 0,
      state.frame[GeometryField.Height] ?? 0,
    ]);
    this.method(klass, "setFrame:", (self, args) => {
      const [x = 0, y = 0, width = 0, height = 0] = readWords(args, RECT_WORDS);
      this.get(self).frame = [x, y, width, height];
    });
    this.method(klass, "setBounds:", (self, args) => {
      const [, , width = 0, height = 0] = readWords(args, RECT_WORDS);
      resize(this.get(self), width, height);
    });
    this.method(klass, "setSize:", (self, args) => {
      const [width = 0, height = 0] = readWords(args, SIZE_WORDS);
      resize(this.get(self), width, height);
    });
    this.method(klass, "setCenter:", (self, args) => {
      const state = this.get(self),
        [x = 0, y = 0] = readWords(args, SIZE_WORDS),
        width = state.frame[GeometryField.Width] ?? 0,
        height = state.frame[GeometryField.Height] ?? 0;
      state.frame = [x - width / HALF, y - height / HALF, width, height];
    });
    this.transforms();
  }
  private transforms(): void {
    const klass = CollectionClass.Attributes;
    this.host.structure(
      klass,
      false,
      "transform3D",
      structureMethod((self, _args, out) => {
        this.get(self).transform.forEach((value, index) =>
          this.host.write(out + index * WORD_BYTES, floatBits(value)),
        );
      }),
    );
    this.host.structure(
      klass,
      false,
      "transform",
      structureMethod((self, _args, out) => {
        const matrix = this.get(self).transform;
        AFFINE_ORDER.forEach((entry, index) =>
          this.host.write(out + index * WORD_BYTES, floatBits(matrix[entry] ?? 0)),
        );
      }),
    );
    this.method(klass, "setTransform3D:", (self, args) => {
      this.get(self).transform = readWords(args, TRANSFORM_WORDS);
    });
    this.method(klass, "setTransform:", (self, args) => {
      const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = readWords(args, AFFINE_WORDS),
        matrix = [...IDENTITY_3D];
      [a, b, c, d, x, y].forEach((value, index) => {
        const entry = AFFINE_ORDER[index];
        if (entry !== undefined) matrix[entry] = value;
      });
      this.get(self).transform = matrix;
    });
  }
  private lifecycle(): void {
    const klass = CollectionClass.Attributes;
    this.method(klass, "copyWithZone:", async (self) => {
      const source = this.get(self),
        copy = this.host.alloc(this.host.read(self));
      await this.configure(copy, {
        path: source.path,
        category: source.category,
        kind: source.kind,
        kindObject: source.kindObject,
      });
      Object.assign(this.get(copy), {
        frame: [...source.frame],
        alpha: source.alpha,
        zIndex: source.zIndex,
        hidden: source.hidden,
        transform: [...source.transform],
      });
      return copy;
    });
    this.method(klass, "dealloc", async (self) => {
      const state = this.states.get(self);
      this.states.delete(self);
      if (state?.pathObject) await this.host.release(state.pathObject);
      if (state?.kindObject) await this.host.release(state.kindObject);
      this.host.destroy(self);
    });
  }
}
