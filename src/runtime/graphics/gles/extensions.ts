import { RenderingAPI } from "../fixed-function/host";
import { hasBlit, type GraphicsContext } from "../gl-parameters";

/** Enables PVRTC support where the browser has it; false when textures need decoding. */
export function pvrtcSupported(gl: GraphicsContext): boolean {
  return Boolean(
    gl.getExtension("WEBGL_compressed_texture_pvrtc") ||
    gl.getExtension("WEBKIT_WEBGL_compressed_texture_pvrtc"),
  );
}

type Requirement = (gl: GraphicsContext) => boolean;
const always: Requirement = () => true;
/** Whether the browser has the extension, which the call also enables. */
const extension =
  (...names: readonly string[]): Requirement =>
  (gl) =>
    names.some((name) => Boolean(gl.getExtension(name)));
/** Whether WebGL 2, or an extension of WebGL 1, offers the feature. */
const coreOr =
  (...names: readonly string[]): Requirement =>
  (gl) =>
    hasBlit(gl) || extension(...names)(gl);

/** Lets half-float textures and renderbuffers be drawn to, where the browser can. */
export const floatTargetsSupported = extension(
  "EXT_color_buffer_half_float",
  "EXT_color_buffer_float",
);

/** The extensions of the emulated device under both rendering APIs. */
const SHARED: readonly (readonly [string, Requirement])[] = [
  ["GL_APPLE_copy_texture_levels", hasBlit],
  ["GL_APPLE_framebuffer_multisample", hasBlit],
  ["GL_APPLE_texture_format_BGRA8888", always],
  ["GL_APPLE_texture_max_level", hasBlit],
  ["GL_EXT_blend_minmax", coreOr("EXT_blend_minmax")],
  ["GL_EXT_debug_label", always],
  ["GL_EXT_debug_marker", always],
  ["GL_EXT_discard_framebuffer", always],
  ["GL_EXT_map_buffer_range", always],
  ["GL_EXT_read_format_bgra", always],
  ["GL_EXT_texture_filter_anisotropic", extension("EXT_texture_filter_anisotropic")],
  ["GL_EXT_texture_storage", hasBlit],
  ["GL_IMG_read_format", always],
  ["GL_IMG_texture_compression_pvrtc", always],
  ["GL_OES_depth24", hasBlit],
  ["GL_OES_element_index_uint", coreOr("OES_element_index_uint")],
  ["GL_OES_fbo_render_mipmap", coreOr("OES_fbo_render_mipmap")],
  ["GL_OES_mapbuffer", always],
  ["GL_OES_packed_depth_stencil", always],
  ["GL_OES_rgb8_rgba8", hasBlit],
  ["GL_OES_vertex_array_object", coreOr("OES_vertex_array_object")],
];
const FIXED_FUNCTION: readonly (readonly [string, Requirement])[] = [
  ["GL_APPLE_texture_2D_limited_npot", always],
  ["GL_EXT_texture_lod_bias", always],
  ["GL_OES_blend_equation_separate", always],
  ["GL_OES_blend_func_separate", always],
  ["GL_OES_blend_subtract", always],
  ["GL_OES_compressed_paletted_texture", always],
  ["GL_OES_draw_texture", always],
  ["GL_OES_framebuffer_object", always],
  ["GL_OES_matrix_palette", always],
  ["GL_OES_point_size_array", always],
  ["GL_OES_point_sprite", always],
  ["GL_OES_read_format", always],
  ["GL_OES_stencil8", always],
  ["GL_OES_stencil_wrap", always],
  ["GL_OES_texture_mirrored_repeat", always],
];
const PROGRAMMABLE: readonly (readonly [string, Requirement])[] = [
  ["GL_APPLE_rgb_422", always],
  ["GL_APPLE_sync", hasBlit],
  ["GL_EXT_draw_instanced", hasBlit],
  ["GL_EXT_instanced_arrays", coreOr("ANGLE_instanced_arrays")],
  ["GL_EXT_occlusion_query_boolean", hasBlit],
  ["GL_EXT_sRGB", coreOr("EXT_sRGB")],
  ["GL_EXT_pvrtc_sRGB", coreOr("EXT_sRGB")],
  ["GL_EXT_shader_texture_lod", coreOr("EXT_shader_texture_lod")],
  ["GL_EXT_shadow_samplers", hasBlit],
  ["GL_EXT_texture_rg", hasBlit],
  ["GL_OES_depth_texture", coreOr("WEBGL_depth_texture")],
  ["GL_OES_texture_float", coreOr("OES_texture_float")],
  ["GL_OES_texture_half_float", coreOr("OES_texture_half_float")],
  ["GL_OES_texture_half_float_linear", coreOr("OES_texture_half_float_linear")],
  ["GL_EXT_color_buffer_half_float", floatTargetsSupported],
  ["GL_OES_standard_derivatives", coreOr("OES_standard_derivatives")],
];

/** The extensions a guest finds in GL_EXTENSIONS: those of the device that work here. */
export function extensionNames(gl: GraphicsContext, api: number): string[] {
  const own = api === RenderingAPI.OpenGLES1 ? FIXED_FUNCTION : PROGRAMMABLE;
  return [...SHARED, ...own]
    .filter(([, supported]) => supported(gl))
    .map(([name]) => name)
    .toSorted();
}
