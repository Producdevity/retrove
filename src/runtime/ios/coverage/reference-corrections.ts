/**
 * What the compiler's list of iOS 7.1 has that iOS 7.1 itself does not: a class or symbol by its
 * name, or a method after its class, with `+` or `-` in front.
 */
export type Corrections = Readonly<Record<string, readonly string[]>>;

/** Informal protocols: a header declares these for objects to implement, and the class does not. */
const INFORMAL: Corrections = {
  UIKit: [
    "UIResponder -cut: -copy: -paste: -select: -selectAll: -delete:",
    "UIResponder -toggleBoldface: -toggleItalics: -toggleUnderline: -increaseSize: -decreaseSize:",
    "UIResponder -makeTextWritingDirectionLeftToRight: -makeTextWritingDirectionRightToLeft:",
  ],
  Foundation: [
    "NSObject -attemptRecoveryFromError:optionIndex: -autoContentAccessingProxy",
    "NSObject -attemptRecoveryFromError:optionIndex:delegate:didRecoverSelector:contextInfo:",
    "NSObject -fileManager:shouldProceedAfterError: -fileManager:willProcessPath:",
  ],
  CoreImage: ["NSObject -provideImageData:bytesPerRow:origin::size::userInfo:"],
  MapKit: [
    "MKShape -setCoordinate:",
    "MKCircle -setCoordinate:",
    "MKPolygon -setCoordinate:",
    "MKPolyline -setCoordinate:",
    "MKPlacemark -setCoordinate:",
    "MKTileOverlay -setCoordinate: -title -subtitle",
  ],
};
/** API that came after iOS 7.1, in headers that do not say so. */
const NEWER: Corrections = {
  UIKit: [
    "UICollectionViewLayout -developmentLayoutDirection -flipsHorizontallyInOppositeLayoutDirection",
    "UIDocument -progress",
    "UIViewController -beginRequestWithExtensionContext:",
    "UIWindowSceneGeometryPreferencesMac",
  ],
  Foundation: ["NSOperationQueue -progress", "NSURLSessionTask -progress"],
  QuartzCore: ["CALayer +layerWithRemoteClientId:"],
  GLKit: ["GLKVertexAttributeParametersFromModelIO"],
  CoreImage: [
    "CIRAWDecoderVersionNone",
    ...["6", "7", "8", "9"].flatMap((version) => [
      `CIRAWDecoderVersion${version}`,
      `CIRAWDecoderVersion${version}DNG`,
    ]),
  ],
  SpriteKit: [
    "SKAction +followPath:speed: +followPath:asOffset:orientToPath:speed:",
    "SKEffectNode -shader -setShader:",
    "SKEmitterNode -shader -setShader: -fieldBitMask -setFieldBitMask:",
    "SKLabelNode +labelNodeWithText:",
    "SKNode +nodeWithFileNamed: -constraints -setConstraints:",
    "SKNode -reachConstraints -setReachConstraints:",
    "SKShapeNode -lineCap -setLineCap: -lineJoin -setLineJoin: -miterLimit -setMiterLimit:",
    "SKShapeNode -lineLength",
    "SKSpriteNode +spriteNodeWithImageNamed:normalMapped: +spriteNodeWithTexture:normalMap:",
    "SKView -textureFromNode:crop:",
  ],
  MediaPlayer: ["MPRemoteCommandCenter -changeRepeatModeCommand -changeShuffleModeCommand"],
  PassKit: ["PKPassRelevantDate"],
  CoreMotion: ["CMBatchedSensorManager"],
  MessageUI: ["MFComposeAssistantViewController", "MFMailDraft"],
  AddressBook: [
    "kABPersonAlternateBirthdayProperty",
    ...["CalendarIdentifier", "Day", "Era", "IsLeapMonth", "Month", "Year"].map(
      (field) => `kABPersonAlternateBirthday${field}Key`,
    ),
  ],
};

/** Each class, function, constant and `Class +selector` that is not in iOS 7.1, by framework. */
export const NOT_IN_REFERENCE: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  [...new Set([...Object.keys(INFORMAL), ...Object.keys(NEWER)])].map((framework) => [
    framework,
    new Set(
      [...(INFORMAL[framework] ?? []), ...(NEWER[framework] ?? [])].flatMap((line) => {
        const [name = "", ...methods] = line.split(" ");
        return methods.length ? methods.map((method) => `${name} ${method}`) : [name];
      }),
    ),
  ]),
);
