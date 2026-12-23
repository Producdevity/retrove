import { WORD_BYTES } from "../../ios/abi/scalars";
import { read32 } from "../../memory/guest-memory";
import { RenderingAPI } from "../fixed-function/host";
import { hasBlit } from "../gl-parameters";
import { float, signed, words3 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { numeric, writeNumber } from "./data";
import {
  Filter,
  lastLevel,
  TextureParameter,
  type Rectangle,
  type TextureRecord,
} from "./texture-state";

const FIXED_ONE = 0x10000;
const FILTERS: ReadonlySet<number> = new Set(Object.values(Filter));
/** Parameters whose value is a number; the rest take enumerants, which GLfixed leaves unscaled. */
const NUMERIC_PARAMETERS: ReadonlySet<number> = new Set([
  TextureParameter.MaxLevel,
  TextureParameter.Anisotropy,
]);
const ANISOTROPY_EXTENSION = "EXT_texture_filter_anisotropic";

function setFilter(host: GlesContext, target: number, name: number, value: number): void {
  const minifying = name === TextureParameter.MinFilter;
  if (!FILTERS.has(value) || (!minifying && value > Filter.Linear))
    return host.setError(Gles.InvalidEnum);
  const record = host.textures.bound(target);
  if (minifying) record.minFilter = value;
  else record.magFilter = value;
  host.textures.applyFilters(target, name);
}

/** Sets one parameter; `value` is a number or an enumerant, whatever type the guest passed. */
function setParameter(host: GlesContext, target: number, name: number, value: number): void {
  const gl = host.gl(),
    record = host.textures.bound(target);
  host.textures.ensureObject(target);
  switch (name) {
    case TextureParameter.MinFilter:
    case TextureParameter.MagFilter:
      return setFilter(host, target, name, value);
    case TextureParameter.GenerateMipmap:
      if (host.currentAPI() !== RenderingAPI.OpenGLES1) return host.setError(Gles.InvalidEnum);
      record.generateMipmap = value !== 0;
      return;
    case TextureParameter.CropRectangle:
    case TextureParameter.ImmutableFormat:
      return host.setError(Gles.InvalidEnum);
    case TextureParameter.CompareMode:
    case TextureParameter.CompareFunction:
    case TextureParameter.MaxLevel:
      if (!hasBlit(gl)) return host.setError(Gles.InvalidEnum);
      if (name === TextureParameter.MaxLevel) {
        if (value < 0) return host.setError(Gles.InvalidValue);
        record.maxLevel = value;
        record.complete = undefined;
        gl.texParameteri(target, name, lastLevel(record));
        return;
      }
      gl.texParameteri(target, name, value);
      if (name === TextureParameter.CompareMode) {
        record.compareMode = value;
        host.textures.applyFilters(target);
      }
      return;
    case TextureParameter.Anisotropy:
      if (!gl.getExtension(ANISOTROPY_EXTENSION)) return host.setError(Gles.InvalidEnum);
      gl.texParameterf(target, name, value);
      return;
    default:
      gl.texParameteri(target, name, value);
  }
}

/** The value the guest set, or undefined for parameters that only the driver keeps. */
function recorded(record: TextureRecord, name: number): readonly number[] | undefined {
  switch (name) {
    case TextureParameter.MinFilter:
      return [record.minFilter];
    case TextureParameter.MagFilter:
      return [record.magFilter];
    case TextureParameter.GenerateMipmap:
      return [Number(record.generateMipmap)];
    case TextureParameter.MaxLevel:
      return [record.maxLevel];
    case TextureParameter.CompareMode:
      return [record.compareMode];
    case TextureParameter.ImmutableFormat:
      return [Number(record.immutableLevels > 0)];
    case TextureParameter.CropRectangle:
      return record.crop;
  }
  return undefined;
}

type Decode = (bits: number, name: number) => number;
const VARIANTS: readonly (readonly [string, Decode])[] = [
  ["i", signed],
  ["f", (bits) => float(bits)],
  ["x", (bits, name) => (NUMERIC_PARAMETERS.has(name) ? signed(bits) / FIXED_ONE : bits)],
];

function setCrop(host: GlesContext, target: number, component: (index: number) => number): void {
  const crop: Rectangle = [0, 0, 0, 0];
  for (const index of crop.keys()) crop[index] = Math.trunc(component(index));
  host.textures.bound(target).crop = crop;
}

/** glTexParameter{i,f,x}[v] and glGetTexParameter{i,f,x}v. */
export function installTextureParameters(host: GlesContext): void {
  for (const [suffix, decode] of VARIANTS) {
    host.bind(`TexParameter${suffix}`, (a) => {
      const [target, name, bits] = words3(a);
      setParameter(host, target, name, decode(bits, name));
    });
    host.bind(`TexParameter${suffix}v`, (a) => {
      const [target, name, pointer] = words3(a),
        word = (index: number) => read32(host.cpu, pointer + index * WORD_BYTES);
      if (name !== TextureParameter.CropRectangle)
        return setParameter(host, target, name, decode(word(0), name));
      if (host.currentAPI() !== RenderingAPI.OpenGLES1) return host.setError(Gles.InvalidEnum);
      const fixed = suffix === "x" ? FIXED_ONE : 1;
      return setCrop(host, target, (index) => decode(word(index), name) / fixed);
    });
    host.bind(`GetTexParameter${suffix}v`, (a) => {
      const [target, name, pointer] = words3(a);
      const values = recorded(host.textures.bound(target), name) ?? [
        numeric(host.gl().getTexParameter(target, name)),
      ];
      const scale =
        suffix === "x" && (NUMERIC_PARAMETERS.has(name) || name === TextureParameter.CropRectangle)
          ? FIXED_ONE
          : 1;
      values.forEach((value, index) =>
        writeNumber(
          host.cpu,
          pointer + index * WORD_BYTES,
          value * scale,
          suffix === "f" ? "float" : "int",
        ),
      );
    });
  }
}
