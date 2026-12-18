/** Keys of kCGImageProperty<Group><Key>, whose value is the key unless an exception says otherwise. */
export const GROUP_KEYS: Readonly<Record<string, string>> = {
  TIFF: `
    Artist Compression Copyright DateTime DocumentName HostComputer ImageDescription Make
    Model Orientation PhotometricInterpretation PrimaryChromaticities ResolutionUnit
    Software TransferFunction WhitePoint XResolution YResolution
  `,
  ExifAux: `
    Firmware FlashCompensation ImageNumber LensID LensInfo LensModel LensSerialNumber
    OwnerName SerialNumber
  `,
  Exif: `
    ApertureValue BodySerialNumber BrightnessValue CFAPattern CameraOwnerName ColorSpace
    ComponentsConfiguration CompressedBitsPerPixel Contrast CustomRendered DateTimeDigitized
    DateTimeOriginal DeviceSettingDescription DigitalZoomRatio ExposureBiasValue
    ExposureIndex ExposureMode ExposureProgram ExposureTime FNumber FileSource Flash
    FlashEnergy FlashPixVersion FocalLenIn35mmFilm FocalLength FocalPlaneResolutionUnit
    FocalPlaneXResolution FocalPlaneYResolution GainControl Gamma ISOSpeed
    ISOSpeedLatitudeyyy ISOSpeedLatitudezzz ISOSpeedRatings ImageUniqueID LensMake LensModel
    LensSerialNumber LensSpecification LightSource MakerNote MaxApertureValue MeteringMode
    OECF PixelXDimension PixelYDimension RecommendedExposureIndex RelatedSoundFile
    Saturation SceneCaptureType SceneType SensingMethod SensitivityType Sharpness
    ShutterSpeedValue SpatialFrequencyResponse SpectralSensitivity StandardOutputSensitivity
    SubjectArea SubjectDistRange SubjectDistance SubjectLocation SubsecTime
    SubsecTimeDigitized SubsecTimeOrginal UserComment Version WhiteBalance
  `,
  GPS: `
    Altitude AltitudeRef AreaInformation DOP DateStamp DestBearing DestBearingRef
    DestDistance DestDistanceRef DestLatitude DestLatitudeRef DestLongitude DestLongitudeRef
    Differental ImgDirection ImgDirectionRef Latitude LatitudeRef Longitude LongitudeRef
    MapDatum MeasureMode ProcessingMethod Satellites Speed SpeedRef Status TimeStamp Track
    TrackRef Version
  `,
  IPTC: `
    ActionAdvised Byline BylineTitle CaptionAbstract Category City Contact
    ContactInfoAddress ContactInfoCity ContactInfoCountry ContactInfoEmails
    ContactInfoPhones ContactInfoPostalCode ContactInfoStateProvince ContactInfoWebURLs
    ContentLocationCode ContentLocationName CopyrightNotice CountryPrimaryLocationCode
    CountryPrimaryLocationName CreatorContactInfo Credit DateCreated DigitalCreationDate
    DigitalCreationTime EditStatus EditorialUpdate ExpirationDate ExpirationTime
    FixtureIdentifier Headline ImageOrientation ImageType Keywords LanguageIdentifier
    ObjectAttributeReference ObjectCycle ObjectName ObjectTypeReference
    OriginalTransmissionReference OriginatingProgram ProgramVersion ProvinceState
    ReferenceDate ReferenceNumber ReferenceService ReleaseDate ReleaseTime RightsUsageTerms
    Scene Source SpecialInstructions StarRating SubLocation SubjectReference
    SupplementalCategory TimeCreated Urgency WriterEditor
  `,
  PNG: `
    Author Chromaticities Copyright CreationTime Description Gamma InterlaceType
    ModificationTime Software Title XPixelsPerMeter YPixelsPerMeter sRGBIntent
  `,
  GIF: `
    DelayTime HasGlobalColorMap ImageColorMap LoopCount UnclampedDelayTime
  `,
  JFIF: `
    DensityUnit IsProgressive Version XDensity YDensity
  `,
  DNG: `
    BackwardVersion CameraSerialNumber LensInfo LocalizedCameraModel UniqueCameraModel
    Version
  `,
  CIFF: `
    CameraSerialNumber ContinuousDrive Description Firmware FlashExposureComp FocusMode
    ImageFileName ImageName ImageSerialNumber LensMaxMM LensMinMM LensModel MeasuredEV
    MeteringMode OwnerName RecordID ReleaseMethod ReleaseTiming SelfTimingTime ShootingMode
    WhiteBalanceIndex
  `,
  MakerCanon: `
    AspectRatioInfo CameraSerialNumber ContinuousDrive Firmware FlashExposureComp
    ImageSerialNumber LensModel OwnerName
  `,
  MakerNikon: `
    CameraSerialNumber ColorMode DigitalZoom FlashExposureComp FlashSetting FocusDistance
    FocusMode ISOSelection ISOSetting ImageAdjustment LensAdapter LensInfo LensType Quality
    SharpenMode ShootingMode ShutterCount WhiteBalanceMode
  `,
  "8BIM": `
    LayerNames
  `,
};
