/** GLKit enumerations and class names, as the iOS 7 headers declare them. */
export const GlkClass = {
  View: "GLKView",
  ViewController: "GLKViewController",
  TextureLoader: "GLKTextureLoader",
  TextureInfo: "GLKTextureInfo",
  BaseEffect: "GLKBaseEffect",
  EffectProperty: "GLKEffectProperty",
  Transform: "GLKEffectPropertyTransform",
  Light: "GLKEffectPropertyLight",
  Material: "GLKEffectPropertyMaterial",
  Texture: "GLKEffectPropertyTexture",
  Fog: "GLKEffectPropertyFog",
  Context: "EAGLContext",
  Layer: "CAEAGLLayer",
  Screen: "UIScreen",
  Object: "NSObject",
  Dictionary: "NSDictionary",
  NotificationCenter: "NSNotificationCenter",
  Application: "UIApplication",
  DisplayLink: "CADisplayLink",
  RunLoop: "NSRunLoop",
} as const;

export const ColorFormat = { RGBA8888: 0, RGB565: 1, SRGBA8888: 2 } as const;
export const DepthFormat = { None: 0, Depth16: 1, Depth24: 2 } as const;
export const StencilFormat = { None: 0, Stencil8: 1 } as const;
export const Multisample = { None: 0, FourX: 1 } as const;

export const LightingType = { PerVertex: 0, PerPixel: 1 } as const;
export const FogMode = { Exp: 0, Exp2: 1, Linear: 2 } as const;
export const TextureEnvMode = { Replace: 0, Modulate: 1, Decal: 2 } as const;

export const AlphaState = { None: 0, NonPremultiplied: 1, Premultiplied: 2 } as const;
export const TextureOrigin = { Unknown: 0, TopLeft: 1, BottomLeft: 2 } as const;

/** GLKVertexAttrib: the attribute locations GLKBaseEffect binds. */
export const VertexAttribute = {
  Position: 0,
  Normal: 1,
  Color: 2,
  TexCoord0: 3,
  TexCoord1: 4,
} as const;

export const TextureLoaderError = {
  FileOrURLNotFound: 0,
  InvalidNSData: 1,
  InvalidCGImage: 2,
  UnknownPathType: 3,
  UnknownFileType: 4,
  PVRAtlasUnsupported: 5,
  CubeMapInvalidNumFiles: 6,
  CompressedTextureUpload: 7,
  UncompressedTextureUpload: 8,
  UnsupportedCubeMapDimensions: 9,
  UnsupportedBitDepth: 10,
  UnsupportedPVRFormat: 11,
  DataPreprocessingFailure: 12,
  MipmapUnsupported: 13,
  UnsupportedOrientation: 14,
  ReorientationFailure: 15,
  AlphaPremultiplicationFailure: 16,
  InvalidEAGLContext: 17,
  IncompatibleFormatSRGB: 18,
  UnsupportedTextureTarget: 19,
} as const;

/** The NSString constants GLKTextureLoader exports; each holds its own name. */
export const TextureLoaderSymbol = {
  ApplyPremultiplication: "GLKTextureLoaderApplyPremultiplication",
  GenerateMipmaps: "GLKTextureLoaderGenerateMipmaps",
  OriginBottomLeft: "GLKTextureLoaderOriginBottomLeft",
  GrayscaleAsAlpha: "GLKTextureLoaderGrayscaleAsAlpha",
  SRGB: "GLKTextureLoaderSRGB",
  ErrorDomain: "GLKTextureLoaderErrorDomain",
  ErrorKey: "GLKTextureLoaderErrorKey",
  GLErrorKey: "GLKTextureLoaderGLErrorKey",
} as const;

/** The exported data symbols of GLKit's math headers. */
export const GlkDataSymbol = {
  Matrix3Identity: "_GLKMatrix3Identity",
  Matrix4Identity: "_GLKMatrix4Identity",
  QuaternionIdentity: "_GLKQuaternionIdentity",
} as const;

export const SCREEN_REFRESH_HERTZ = 60;
export const DEFAULT_FRAMES_PER_SECOND = 30;
export const BOOL_MASK = 0xff;
