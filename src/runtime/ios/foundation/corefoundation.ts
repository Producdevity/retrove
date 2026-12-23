import { installAllocators } from "./core-foundation/allocator";
import { timeFunctions } from "./core-foundation/time-functions";
import { valueFunctions } from "./core-foundation/value-functions";
import { bundleExtraFunctions } from "./core-foundation/bundle-extra-functions";
import { bundleCodeFunctions } from "./core-foundation/bundle-code-functions";
import { bundleQueries } from "./core-foundation/bundle-queries";
import { localeFunctions } from "./core-foundation/locale-functions";
import { preferencesFunctions } from "./core-foundation/preferences-functions";
import { urlFunctions } from "./core-foundation/url-functions";
import { urlAccessFunctions } from "./core-foundation/url-access-functions";
import { urlBytesFunctions } from "./core-foundation/url-bytes-functions";
import { urlResourceFunctions } from "./core-foundation/url-resource-functions";
import { timerFunctions } from "./core-foundation/timer-functions";
import { typeFunctions } from "./core-foundation/type-functions";
import { bitVectorFunctions } from "./bit-vectors";
import { bagFunctions } from "./core-foundation/bag-functions";
import { calendarFunctions } from "./core-foundation/calendar-functions";
import { numberFormatterFunctions } from "./core-foundation/number-formatter-functions";
import { dateFormatterFunctions } from "./core-foundation/date-formatter-functions";
import { binaryHeapFunctions } from "./core-foundation/binary-heap-functions";
import { stringTokenizerFunctions } from "./core-foundation/string-tokenizer-functions";
import { treeFunctions } from "./core-foundation/tree-functions";
import { collectionFunctions } from "./core-foundation/collection-functions";
import { Collections } from "./core-foundation/collections";
import { dataFunctions } from "./core-foundation/data-functions";
import { dataSymbols } from "./core-foundation/data-symbols";
import { numberType, numberValue } from "./core-foundation/number-value";
import { mutableStringFunctions } from "./core-foundation/mutable-strings";
import { propertyListFunctions } from "./core-foundation/property-list-functions";
import { attributedStringFunctions } from "./core-foundation/attributed-string-functions";
import { characterSetFunctions } from "./core-foundation/character-set-functions";
import { percentFunctions } from "./core-foundation/percent";
import { stringExtraFunctions } from "./core-foundation/string-extra-functions";
import { stringFindFunctions } from "./core-foundation/string-find-functions";
import { externalStringFunctions } from "./core-foundation/external-strings";
import { stringEdits } from "./core-foundation/string-edits";
import { stringTransforms } from "./core-foundation/string-transform-functions";
import { stringQueries, stringSearches } from "./core-foundation/string-queries";
import { stringFunctions } from "./core-foundation/strings";
import { streamFunctions } from "./core-foundation/stream-functions";
import { uuidFunctions } from "./core-foundation/uuid";
import { mediaFunctions, mediaParts } from "../media/media-functions";
import type { CoreFoundation, CoreFoundationHost } from "./core-foundation/types";

export type { CoreFoundation, CoreFoundationHost } from "./core-foundation/types";
const MUTABLE_STRING_SIZE = 16;
const UUID_SIZE = 20;

export function coreFoundation(host: CoreFoundationHost): CoreFoundation {
  host.hostClass("CFUUID", "NSObject", UUID_SIZE);
  host.hostClass("NSMutableString", "NSString", MUTABLE_STRING_SIZE);
  const symbols = dataSymbols(host);
  const allocators = installAllocators(host);
  const collections = new Collections(host);
  const data = dataFunctions(host, allocators.release);
  const media = mediaParts({
    ...host,
    pairs: (pointer) => collections.entries(pointer) ?? host.foundation.entries(pointer),
    defaultAllocator: allocators.current,
    allocate: allocators.reserve,
    deallocate: allocators.release,
    createAllocator: allocators.create,
  });
  return {
    host,
    media,
    funcs: {
      ...bitVectorFunctions({
        ...host,
        string: host.makeString,
        readBytes: (pointer, count) => host.cpu.read(pointer, count),
        writeBytes: (pointer, bytes) => host.cpu.write(pointer, bytes),
      }),
      ...bagFunctions(host, collections, symbols),
      ...binaryHeapFunctions(host, symbols),
      ...treeFunctions(host),
      ...dateFormatterFunctions(host),
      ...numberFormatterFunctions(host),
      ...calendarFunctions(host),
      ...stringTokenizerFunctions(host),
      ...collectionFunctions(host, collections, symbols),
      ...allocators.functions,
      ...typeFunctions(host),
      ...timeFunctions(host),
      ...timerFunctions(host),
      ...valueFunctions(host),
      ...urlFunctions(host),
      ...urlBytesFunctions(host),
      ...urlResourceFunctions(host),
      ...urlAccessFunctions(host),
      ...bundleQueries(host),
      ...bundleExtraFunctions(host),
      ...bundleCodeFunctions(host),
      ...localeFunctions(host),
      ...preferencesFunctions(host),
      _CFNumberGetValue: numberValue(host.cpu, host.foundation),
      _CFNumberGetType: numberType(host),
      _CFMakeCollectable: (a) => a(0),
      _CFRunLoopGetCurrent: () => host.getRunLoop(),
      ...stringFunctions(host),
      ...mutableStringFunctions(host),
      ...stringQueries(host, (pointer) => collections.array(pointer)),
      ...stringSearches(host),
      ...stringEdits(host),
      ...stringTransforms(host),
      ...stringExtraFunctions(host, allocators.release),
      ...stringFindFunctions(host, collections),
      ...externalStringFunctions(host, allocators.release),
      ...data,
      ...streamFunctions(host, (a) => data["_CFDataCreateWithBytesNoCopy"]?.(a)),
      ...percentFunctions(host),
      ...uuidFunctions(host),
      ...propertyListFunctions(host),
      ...characterSetFunctions(host),
      ...attributedStringFunctions(host),
      ...mediaFunctions(media),
    },
    resolveData: (name) => symbols.resolve(name) ?? allocators.data(name),
    dictionaryEntries: (pointer) => collections.entries(pointer),
  };
}
