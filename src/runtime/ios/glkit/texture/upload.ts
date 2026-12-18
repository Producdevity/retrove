import { TextureLoaderError } from "../constants";
import type { Gl } from "../gl";
import { GlEnum } from "../gl-constants";
import { TextureLoadError } from "./errors";
import type { TextureData } from "./prepare";

const UNPACK_BYTE_ALIGNMENT = 1;
const MAX_ERROR_DRAIN = 8;
const BORDER = 0;

const faceTarget = (data: TextureData, face: number): number =>
  data.target === GlEnum.TextureCubeMap ? GlEnum.TextureCubeMapPositiveX + face : data.target;

async function uploadFaces(gl: Gl, data: TextureData): Promise<void> {
  for (const [face, levels] of data.faces.entries())
    for (const [level, { width, height, data: bytes }] of levels.entries())
      await gl.withBytes(bytes, (pointer) =>
        data.compressedFormat
          ? gl.call(
              "CompressedTexImage2D",
              faceTarget(data, face),
              level,
              data.compressedFormat,
              width,
              height,
              BORDER,
              bytes.length,
              pointer,
            )
          : gl.call(
              "TexImage2D",
              faceTarget(data, face),
              level,
              data.internalFormat,
              width,
              height,
              BORDER,
              data.format,
              data.type,
              pointer,
            ),
      );
}
async function firstError(gl: Gl): Promise<number> {
  let first: number = GlEnum.NoError;
  for (let drained = 0; drained < MAX_ERROR_DRAIN; drained++) {
    const error = (await gl.call("GetError")) | 0;
    if (error === GlEnum.NoError) break;
    first ||= error;
  }
  return first;
}
function failure(data: TextureData, error: number): TextureLoadError {
  if (data.internalFormat === GlEnum.SrgbAlphaExt)
    return new TextureLoadError(
      TextureLoaderError.IncompatibleFormatSRGB,
      "This context cannot upload sRGB textures",
      error,
    );
  return data.compressedFormat
    ? new TextureLoadError(
        TextureLoaderError.CompressedTextureUpload,
        "The compressed texture upload failed",
        error,
      )
    : new TextureLoadError(
        TextureLoaderError.UncompressedTextureUpload,
        "The texture upload failed",
        error,
      );
}
/** Parameters GLKTextureLoader gives every texture: clamped, linear, trilinear when mipmapped. */
async function setParameters(gl: Gl, data: TextureData, mipmapped: boolean): Promise<void> {
  const parameters: readonly (readonly [number, number])[] = [
    [GlEnum.TextureMinFilter, mipmapped ? GlEnum.LinearMipmapLinear : GlEnum.Linear],
    [GlEnum.TextureMagFilter, GlEnum.Linear],
    [GlEnum.TextureWrapS, GlEnum.ClampToEdge],
    [GlEnum.TextureWrapT, GlEnum.ClampToEdge],
  ];
  for (const [name, value] of parameters) await gl.call("TexParameteri", data.target, name, value);
}
/** Creates a texture on the current context and leaves the caller's texture and alignment bound. */
export async function uploadTexture(
  gl: Gl,
  data: TextureData,
  levelsInFile: number,
): Promise<number> {
  const bindingQuery =
    data.target === GlEnum.TextureCubeMap ? GlEnum.TextureBindingCubeMap : GlEnum.TextureBinding2D;
  const previousTexture = await gl.integer(bindingQuery),
    previousAlignment = await gl.integer(GlEnum.UnpackAlignment);
  await firstError(gl);
  const name = await gl.generate("Textures");
  try {
    await gl.call("BindTexture", data.target, name);
    await gl.call("PixelStorei", GlEnum.UnpackAlignment, UNPACK_BYTE_ALIGNMENT);
    await uploadFaces(gl, data);
    if (data.generateMipmaps) await gl.call("GenerateMipmap", data.target);
    await setParameters(gl, data, data.generateMipmaps || levelsInFile > 1);
    const error = await firstError(gl);
    if (error !== GlEnum.NoError) throw failure(data, error);
    return name;
  } catch (error) {
    await gl.remove("Textures", name);
    throw error;
  } finally {
    await gl.call("PixelStorei", GlEnum.UnpackAlignment, previousAlignment);
    await gl.call("BindTexture", data.target, previousTexture);
  }
}
