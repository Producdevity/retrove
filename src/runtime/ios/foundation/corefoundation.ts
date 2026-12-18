import { installAllocators } from "./core-foundation/allocator";
import { timeFunctions } from "./core-foundation/time-functions";
import { valueFunctions } from "./core-foundation/value-functions";
import { bundleQueries } from "./core-foundation/bundle-queries";
import { localeFunctions } from "./core-foundation/locale-functions";
import { preferencesFunctions } from "./core-foundation/preferences-functions";
import { urlFunctions } from "./core-foundation/url-functions";
import { timerFunctions } from "./core-foundation/timer-functions";
import { typeFunctions } from "./core-foundation/type-functions";
import { bitVectorFunctions } from "./bit-vectors";
import { collectionFunctions } from "./core-foundation/collection-functions";
import { Collections } from "./core-foundation/collections";
import { dataSymbols } from "./core-foundation/data-symbols";
import { numberType, numberValue } from "./core-foundation/number-value";
import { mutableStringFunctions } from "./core-foundation/mutable-strings";
import { percentFunctions } from "./core-foundation/percent";
import { stringEdits } from "./core-foundation/string-edits";
import { stringQueries, stringSearches } from "./core-foundation/string-queries";
import { stringFunctions } from "./core-foundation/strings";
import { uuidFunctions } from "./core-foundation/uuid";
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
  return {
    funcs: {
      ...bitVectorFunctions({
        ...host,
        string: host.makeString,
        readBytes: (pointer, count) => host.cpu.read(pointer, count),
      }),
      ...collectionFunctions(host, collections, symbols),
      ...allocators.functions,
      ...typeFunctions(host),
      ...timeFunctions(host),
      ...timerFunctions(host),
      ...valueFunctions(host),
      ...urlFunctions(host),
      ...bundleQueries(host),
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
      ...percentFunctions(host),
      ...uuidFunctions(host),
    },
    resolveData: (name) => symbols.resolve(name) ?? allocators.data(name),
    dictionaryEntries: (pointer) => collections.entries(pointer),
  };
}
