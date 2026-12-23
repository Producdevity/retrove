/** CFTypeIDs: one registry for CoreFoundation and Quartz so no two types share an id. */
export const CORE_FOUNDATION_TYPES = [
  "CFAllocator",
  "CFArray",
  "CFAttributedString",
  "CFBag",
  "CFBitVector",
  "CFBoolean",
  "CFBundle",
  "CFCalendar",
  "CFCharacterSet",
  "CFData",
  "CFDate",
  "CFDateFormatter",
  "CFDictionary",
  "CFError",
  "CFLocale",
  "CFNull",
  "CFNumber",
  "CFNumberFormatter",
  "CFRunLoop",
  "CFRunLoopObserver",
  "CFRunLoopSource",
  "CFRunLoopTimer",
  "CFSet",
  "CFReadStream",
  "CFString",
  "CFTimeZone",
  "CFURL",
  "CFUUID",
  "CFWriteStream",
  "CFNotificationCenter",
  "CFBinaryHeap",
  "CFTree",
  "CFStringTokenizer",
  "CMBlockBuffer",
  "CMFormatDescription",
  "CMSampleBuffer",
  "CVPixelBuffer",
  "CVPixelBufferPool",
  "CVOpenGLESTexture",
  "CVOpenGLESTextureCache",
  "CFFileDescriptor",
  "CFMachPort",
  "CFMessagePort",
  "CFFileSecurity",
  "CFURLEnumerator",
  "CFPlugInInstance",
  "CFSocket",
  "CFHost",
  "CFHTTPMessage",
  "CFHTTPAuthentication",
  "CFNetService",
  "CFNetServiceBrowser",
  "CFNetServiceMonitor",
  "CMBufferQueue",
  "CMSimpleQueue",
  "CMClock",
  "CMTimebase",
  "CMMemoryPool",
  "MTAudioProcessingTap",
] as const;
export type CoreFoundationType = (typeof CORE_FOUNDATION_TYPES)[number];

export const QUARTZ_TYPES = [
  "CGContext",
  "CGColor",
  "CGColorSpace",
  "CGDataProvider",
  "CGImage",
  "CGGradient",
  "CGLayer",
  "CGPath",
  "CGFunction",
  "CGShading",
  "CGPattern",
  "CGDataConsumer",
  "CGFont",
  "CGImageSource",
  "CGImageDestination",
  "CTFont",
  "CTLine",
  "CTFramesetter",
  "CTFrame",
  "CTRun",
  "CTTypesetter",
  "CTParagraphStyle",
  "CTRunDelegate",
  "CTFontDescriptor",
  "CTFontCollection",
  "CTTextTab",
  "CTGlyphInfo",
] as const;
/** Types of the PDF part, which brings the functions that report them. */
const PDF_TYPES = ["CGPDFDocument", "CGPDFPage"] as const;
const ALL_QUARTZ_TYPES = [...QUARTZ_TYPES, ...PDF_TYPES];
export type QuartzType = (typeof ALL_QUARTZ_TYPES)[number];

/** The first CoreFoundation id is 1; 0 is what CFGetTypeID reports for objects that are not CF types. */
export const NOT_A_TYPE = 0;
const FIRST_CORE_FOUNDATION_ID = 1;
export const FIRST_QUARTZ_ID = 0x4347;

export const coreFoundationTypeId = (type: CoreFoundationType): number =>
  FIRST_CORE_FOUNDATION_ID + CORE_FOUNDATION_TYPES.indexOf(type);
export const quartzTypeId = (type: QuartzType): number =>
  FIRST_QUARTZ_ID + ALL_QUARTZ_TYPES.indexOf(type);

/** The name CFCopyTypeIDDescription reports, or undefined for an id nothing registered. */
export function typeIdName(id: number): string | undefined {
  return (
    CORE_FOUNDATION_TYPES[id - FIRST_CORE_FOUNDATION_ID] ?? ALL_QUARTZ_TYPES[id - FIRST_QUARTZ_ID]
  );
}

/** SCNetworkReachabilityGetTypeID; outside the CoreFoundation and Quartz ranges. */
export const NETWORK_REACHABILITY_TYPE_ID = 0x5343;
