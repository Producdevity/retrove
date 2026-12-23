import { FACE_DETECTOR } from "./objects/detectors";
import { selfNamed } from "../frameworks/framework";
import { Attribute, CATEGORY_PREFIX } from "./objects/attributes";

const ATTRIBUTE_TYPES = `Angle Boolean Color Count Distance Image Integer Offset Position Position3
  Rectangle Scalar Time Transform`;
const CATEGORIES = `Blur BuiltIn ColorAdjustment ColorEffect CompositeOperation DistortionEffect
  Generator GeometryAdjustment Gradient HalftoneEffect HighDynamicRange Interlaced NonSquarePixels
  Reduction Sharpen StillImage Stylize TileEffect Transition Video`;
/** Inputs that a `kCIInput…Key` constant names; the value is `input…`. */
const INPUTS = `Angle AspectRatio BackgroundImage Brightness Center Color Contrast EV Extent Image
  Intensity MaskImage Radius Saturation Scale Sharpness TargetImage Time Transform Version Width`;
const FEATURES = `Face QRCode Rectangle Text`;
const words = (text: string) => text.trim().split(/\s+/u);

/** The attribute constants by the end of their name, where it is not the end of their value. */
const ATTRIBUTES = {
  Class: Attribute.Class,
  Default: Attribute.Default,
  DisplayName: Attribute.DisplayName,
  FilterCategories: Attribute.FilterCategories,
  FilterDisplayName: Attribute.FilterDisplayName,
  FilterName: Attribute.FilterName,
  Identity: Attribute.Identity,
  Max: Attribute.Maximum,
  Min: Attribute.Minimum,
  Name: Attribute.Name,
  SliderMax: Attribute.SliderMaximum,
  SliderMin: Attribute.SliderMinimum,
  Type: Attribute.Type,
} as const;

export const CoreImageSymbols: ReadonlyMap<string, string> = new Map([
  ...Object.entries(ATTRIBUTES).map(([name, value]) => [`_kCIAttribute${name}`, value] as const),
  ...words(ATTRIBUTE_TYPES).map(
    (name) => [`_kCIAttributeType${name}`, `${Attribute.Type}${name}`] as const,
  ),
  ...words(CATEGORIES).map((name) => [`_kCICategory${name}`, `${CATEGORY_PREFIX}${name}`] as const),
  ...words(INPUTS).map((name) => [`_kCIInput${name}Key`, `input${name}`] as const),
  ...words(FEATURES).map((name) => [`_CIFeatureType${name}`, name] as const),
  ["_kCIOutputImageKey", "outputImage"],
  ["_kCIContextOutputColorSpace", "output_color_space"],
  ["_kCIContextOutputPremultiplied", "output_premultiplied"],
  ["_kCIContextUseSoftwareRenderer", "software_renderer"],
  ["_kCIContextWorkingColorSpace", "working_color_space"],
  ...selfNamed(
    `CIDetectorAccuracy CIDetectorAccuracyHigh CIDetectorAccuracyLow CIDetectorEyeBlink
     CIDetectorImageOrientation CIDetectorMinFeatureSize CIDetectorSmile CIDetectorTracking
     ${FACE_DETECTOR} kCIImageAutoAdjustEnhance kCIImageAutoAdjustFeatures kCIImageAutoAdjustRedEye
     kCIImageColorSpace kCIImageProperties`,
  ),
]);
