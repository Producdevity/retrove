/** A structure a host method passes in registers or returns through memory. */
export interface StructureType {
  readonly encoding: string;
  readonly words: number;
}
/** The type code of a scalar or object, or a structure. */
export type HostKeyType = "B" | "i" | "f" | "d" | "@" | StructureType;

const floats = (name: string, count: number): StructureType => ({
  encoding: `{${name}=${"f".repeat(count)}}`,
  words: count,
});
const PAIR = 2,
  QUAD = 4,
  AFFINE = 6,
  MATRIX = 16;
const POINT = floats("CGPoint", PAIR);
const SIZE = floats("CGSize", PAIR);
const RECT: StructureType = { encoding: "{CGRect={CGPoint=ff}{CGSize=ff}}", words: QUAD };
const INSETS = floats("UIEdgeInsets", QUAD);
const AFFINE_TRANSFORM = floats("CGAffineTransform", AFFINE);
const TRANSFORM_3D = floats("CATransform3D", MATRIX);

const KEYS: readonly (readonly [HostKeyType, string])[] = [
  [
    "B",
    `hidden enabled selected highlighted opaque clipsToBounds masksToBounds on animating editable
    selectable userInteractionEnabled multipleTouchEnabled exclusiveTouch doubleSided scrollEnabled
    pagingEnabled directionalLockEnabled bounces alwaysBounceHorizontal alwaysBounceVertical
    secureTextEntry shouldRasterize removedOnCompletion autoreverses geometryFlipped
    navigationBarHidden toolbarHidden translucent hidesWhenStopped continuous autoresizesSubviews
    adjustsFontSizeToFitWidth clearsContextBeforeDrawing clearsOnBeginEditing allowsEdgeAntialiasing
    showsHorizontalScrollIndicator showsVerticalScrollIndicator showsTouchWhenHighlighted
    needsDisplayOnBoundsChange allowsSelection hidesBottomBarWhenPushed wantsFullScreenLayout`,
  ],
  [
    "i",
    `tag contentMode autoresizingMask textAlignment numberOfLines lineBreakMode borderStyle
    keyboardType returnKeyType autocapitalizationType autocorrectionType barStyle selectionStyle
    accessoryType separatorStyle numberOfPages currentPage selectedSegmentIndex selectedIndex
    activityIndicatorViewStyle modalPresentationStyle modalTransitionStyle zoom`,
  ],
  [
    "f",
    `alpha opacity cornerRadius borderWidth shadowOpacity shadowRadius zPosition anchorPointZ
    rasterizationScale contentsScale contentScaleFactor minimumValue maximumValue progress speed
    repeatCount zoomScale minimumZoomScale maximumZoomScale rowHeight sectionHeaderHeight
    sectionFooterHeight minimumScaleFactor minimumFontSize lineWidth miterLimit strokeStart
    strokeEnd lineDashPhase birthRate stepValue`,
  ],
  ["d", "duration beginTime timeOffset repeatDuration animationDuration"],
  ["@", "contents backgroundColor borderColor shadowColor fillColor strokeColor"],
  [POINT, "center position anchorPoint contentOffset startPoint endPoint emitterPosition"],
  [SIZE, "size contentSize intrinsicContentSize shadowOffset itemSize emitterSize"],
  [RECT, "frame bounds contentsRect contentsCenter applicationFrame contentStretch"],
  [
    INSETS,
    `contentInset scrollIndicatorInsets contentEdgeInsets titleEdgeInsets imageEdgeInsets
    textContainerInset separatorInset sectionInset`,
  ],
  [AFFINE_TRANSFORM, "affineTransform"],
  [TRANSFORM_3D, "sublayerTransform"],
];
const TYPES: ReadonlyMap<string, HostKeyType> = new Map(
  KEYS.flatMap(([type, keys]) => keys.split(/\s+/u).map((key) => [key, type] as const)),
);

/** What a property of Retrove's own classes holds, as their methods carry no type encodings. */
export function hostKeyType(key: string, layer: boolean): HostKeyType | undefined {
  if (key === "transform") return layer ? TRANSFORM_3D : AFFINE_TRANSFORM;
  return TYPES.get(key);
}
