import { after } from "../../libc/files/eventually";
import {
  CORE_FOUNDATION_TYPES,
  NOT_A_TYPE,
  QUARTZ_TYPES,
  coreFoundationTypeId,
  quartzTypeId,
  typeIdName,
  type CoreFoundationType,
  type QuartzType,
} from "../../abi/type-ids";
import type { CoreFoundationFunction, CoreFoundationHost } from "./types";

/** Classes that decide a CFTypeID: a subclass before its parent, else common classes first. */
const CLASS_TYPES: readonly (readonly [string, CoreFoundationType | QuartzType])[] = [
  ["CFAllocator", "CFAllocator"],
  ["CFBitVector", "CFBitVector"],
  ["CFBag", "CFBag"],
  ["CFBinaryHeap", "CFBinaryHeap"],
  ["CFTree", "CFTree"],
  ["CFStringTokenizer", "CFStringTokenizer"],
  ["CMBlockBuffer", "CMBlockBuffer"],
  ["CMFormatDescription", "CMFormatDescription"],
  ["CMSampleBuffer", "CMSampleBuffer"],
  ["CVPixelBuffer", "CVPixelBuffer"],
  ["CVPixelBufferPool", "CVPixelBufferPool"],
  ["CVOpenGLESTexture", "CVOpenGLESTexture"],
  ["CVOpenGLESTextureCache", "CVOpenGLESTextureCache"],
  ["CFUUID", "CFUUID"],
  ["NSString", "CFString"],
  ["NSArray", "CFArray"],
  ["NSDictionary", "CFDictionary"],
  ["NSSet", "CFSet"],
  ["NSData", "CFData"],
  ["NSDate", "CFDate"],
  ["NSURL", "CFURL"],
  ["NSTimeZone", "CFTimeZone"],
  ["NSLocale", "CFLocale"],
  ["NSCalendar", "CFCalendar"],
  ["NSNull", "CFNull"],
  ["NSError", "CFError"],
  ["NSCharacterSet", "CFCharacterSet"],
  ["NSAttributedString", "CFAttributedString"],
  ["NSRunLoop", "CFRunLoop"],
  ["NSTimer", "CFRunLoopTimer"],
  ["__CFRunLoopSource", "CFRunLoopSource"],
  ["__CFRunLoopObserver", "CFRunLoopObserver"],
  ["NSBundle", "CFBundle"],
  ["NSDateFormatter", "CFDateFormatter"],
  ["NSNumberFormatter", "CFNumberFormatter"],
  ["NSInputStream", "CFReadStream"],
  ["NSOutputStream", "CFWriteStream"],
  ["NSNotificationCenter", "CFNotificationCenter"],
  ["CFFileDescriptor", "CFFileDescriptor"],
  ["NSMachPort", "CFMachPort"],
  ["CFMessagePort", "CFMessagePort"],
  ["CFFileSecurity", "CFFileSecurity"],
  ["CFURLEnumerator", "CFURLEnumerator"],
  ["CFPlugInInstance", "CFPlugInInstance"],
  ["CFHost", "CFHost"],
  ["__CFHTTPMessage", "CFHTTPMessage"],
  ["_CFHTTPAuthentication", "CFHTTPAuthentication"],
  ["__CFNetService", "CFNetService"],
  ["__CFNetServiceBrowser", "CFNetServiceBrowser"],
  ["__CFNetServiceMonitor", "CFNetServiceMonitor"],
  ["__CFDarwinNotificationCenter", "CFNotificationCenter"],
  ["UIFont", "CTFont"],
  ["UIFontDescriptor", "CTFontDescriptor"],
  ["NSTextTab", "CTTextTab"],
  ["CMBufferQueue", "CMBufferQueue"],
  ["CMSimpleQueue", "CMSimpleQueue"],
  ["CMClock", "CMClock"],
  ["CMTimebase", "CMTimebase"],
  ["CMMemoryPool", "CMMemoryPool"],
  ["MTAudioProcessingTap", "MTAudioProcessingTap"],
];
const NUMBER_CLASS = "NSNumber";

/** The CFTypeID of any object the guest can hold, or NOT_A_TYPE for pointers CoreFoundation does not know. */
export function typeIdOf(host: CoreFoundationHost, pointer: number): number {
  if (!pointer) return NOT_A_TYPE;
  const quartz = host.quartzTypeId(pointer);
  if (quartz !== undefined) return quartz;
  if (host.isKind(pointer, NUMBER_CLASS))
    return coreFoundationTypeId(
      typeof host.foundation.unbox(pointer) === "boolean" ? "CFBoolean" : "CFNumber",
    );
  const match = CLASS_TYPES.find(([name]) => host.isKind(pointer, name));
  if (!match) return NOT_A_TYPE;
  const type = match[1],
    drawn = QUARTZ_TYPES.find((each) => each === type),
    plain = CORE_FOUNDATION_TYPES.find((each) => each === type);
  return drawn ? quartzTypeId(drawn) : plain ? coreFoundationTypeId(plain) : NOT_A_TYPE;
}

export function typeFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const functions: Record<string, CoreFoundationFunction> = {
    _CFGetTypeID: (a) => typeIdOf(host, a(0)),
    _CFCopyDescription: (a) =>
      after(host.foundation.described(a(0)), (value) => host.makeString(value)),
    _CFCopyTypeIDDescription: (a) => {
      const name = typeIdName(a(0));
      return name ? host.makeString(name) : 0;
    },
    // A CFPlugIn is the CFBundle it is made from.
    _CFPlugInGetTypeID: () => coreFoundationTypeId("CFBundle"),
    _CFAutorelease: (a) => host.autorelease(a(0)),
  };
  for (const type of CORE_FOUNDATION_TYPES)
    functions[`_${type}GetTypeID`] = () => coreFoundationTypeId(type);
  return functions;
}
