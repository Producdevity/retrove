import { installConveniences } from "./conveniences";
import { installMutableProperties } from "./mutable-properties";
import { after, type Eventually } from "../libc/files/eventually";
import { installArrayEdits } from "./collections/array-edits";
import { installArrayBlocksAndRanges } from "./collections/array-methods";
import { installArrayQueries } from "./collections/array-queries";
import { installContainers } from "./containers/bindings";
import { installNotificationQueue } from "./notification-queue";
import { installCountedSets } from "./collections/counted-set";
import { installDataExtras } from "./collections/data-extras";
import { installDictionaryExtras } from "./collections/dictionary-extras";
import { installDictionaryBlocksAndKeys } from "./collections/dictionary-methods";
import { installOrderedSets } from "./collections/ordered-set";
import { installIndexSetBlocks } from "./collections/index-set-blocks";
import { installSetExtras } from "./collections/set-extras";
import { installSetAlgebra } from "./collections/set-methods";
import { installSortDescriptors } from "./collections/sort-descriptors";
import { installMetadataQuery } from "./metadata-query";
import { FastEnumeration } from "./fast-enumeration";
import { createHelpers } from "./host/helpers";
import { installDevice } from "./host/install-device";
import { installDictionaries } from "./host/install-dictionaries";
import { installBundles } from "./host/install-bundles";
import { installEnumerators } from "./host/install-enumerators";
import { installUuids } from "./host/install-identifiers";
import { installLocales, installNullAndJson } from "./host/install-json-locale";
import { installLocaleExtras } from "./host/install-locale-extras";
import { installNotifications } from "./host/install-notifications";
import { installDecimalOperations } from "./decimal/operations";
import { installProgress } from "./progress/bindings";
import { installByteCountFormatter } from "./byte-count-formatter";
import { installUndoManager } from "./undo/bindings";
import { installValueTransformers } from "./value-transformers";
import { installNumberHosts } from "./host/install-numbers";
import { installConnections } from "./host/install-connections";
import { createLoader, installResponses } from "./host/install-responses";
import { installOperationService, installRequestObjects } from "./host/install-requests";
import { installProcessInfo } from "./host/install-process-info";
import { installServices } from "./host/install-services";
import { installStringLines } from "./host/install-string-lines";
import { installStrings } from "./host/install-strings";
import { installThreads } from "./host/install-threads";
import { installUrls } from "./host/install-urls";
import { installWebViews } from "./host/install-web-views";
import {
  Late,
  type FoundationBase,
  type FoundationContext,
  type FoundationParams,
} from "./host/types";
import { LoopSources } from "./loop-sources";
import { installKeyValues } from "./key-values";
import { installUrlComponents } from "./url-components/bindings";
import { installURLProtocol } from "./url-protocol/bindings";
import { installUrlSessions } from "./url-session/bindings";
import { installCookies } from "./networking/cookies";
import { installCredentials } from "./networking/credentials";
import { installNetServices } from "./networking/net-services";
import { installPredicates } from "./predicates/bindings";
import { installRegularExpressions } from "./text/regular-expression-host";

function createBase(params: FoundationParams): FoundationBase {
  const { read, write, heap } = params;
  return {
    ...params,
    method: params.method,
    structureMethod: params.method,
    diagnostic: params.diagnostic ?? (() => undefined),
    state: {
      dicts: new Map(),
      numbers: new Map(),
      urls: new Map(),
      requests: new Map(),
      responses: new Map(),
      requestProperties: new Map(),
      mainRequests: [],
      enumeration: new FastEnumeration({
        read,
        write,
        allocate: (bytes) => heap.zero(bytes),
        free: (pointer) => heap.free(pointer),
      }),
    },
    late: { dates: new Late("dates"), decimals: new Late("decimal numbers") },
  };
}

function installAll(ctx: FoundationContext) {
  installNumberHosts(ctx);
  installDecimalOperations(ctx);
  installProgress(ctx);
  installValueTransformers(ctx);
  installUndoManager(ctx);
  installByteCountFormatter(ctx);
  installDictionaries(ctx);
  installEnumerators(ctx);
  installArrayBlocksAndRanges(ctx);
  installSortDescriptors(ctx);
  installMetadataQuery(ctx);
  installArrayQueries(ctx);
  installArrayEdits(ctx);
  installDataExtras(ctx);
  installIndexSetBlocks(ctx);
  installDictionaryBlocksAndKeys(ctx);
  installDictionaryExtras(ctx);
  installSetAlgebra(ctx);
  installSetExtras(ctx);
  installCountedSets(ctx);
  installOrderedSets(ctx);
  installContainers(ctx);
  installKeyValues(ctx);
  installMutableProperties(ctx);
  ctx.method("NSObject", false, "description", (self) =>
    after(ctx.h.objectDescription(self), ctx.string),
  );
  const predicates = installPredicates(ctx);
  installRegularExpressions(ctx);
  installNullAndJson(ctx);
  const locales = installLocales(ctx);
  installLocaleExtras(ctx, locales);
  installStrings(ctx);
  installStringLines(ctx);
  installServices(ctx, locales);
  installProcessInfo(ctx);
  installUrls(ctx);
  installUrlComponents(ctx);
  installBundles(ctx);
  installCookies(ctx);
  installCredentials(ctx);
  installNetServices(ctx);
  installUuids(ctx);
  installWebViews(ctx);
  const operations = installOperationService(ctx);
  const transfers = installURLProtocol(ctx, installRequestObjects(ctx));
  installResponses(ctx);
  const connections = installConnections(ctx, operations, transfers);
  installUrlSessions(ctx, createLoader(ctx), () => operations.main(), transfers);
  installDevice(ctx);
  const { threadIdentity } = installThreads(ctx);
  installNotifications(ctx);
  installNotificationQueue(ctx);
  return { operations, connections, threadIdentity, predicates };
}

/** Foundation objects shared by the guest's UIKit bootstrap and property lists. */
export function foundation(params: FoundationParams) {
  const base = createBase(params);
  const ctx: FoundationContext = { ...base, h: createHelpers(base) };
  const { operations, connections, threadIdentity, predicates } = installAll(ctx);
  const { h, state } = ctx;
  const loopSources = new LoopSources();
  loopSources.add(connections);
  /** Callbacks taken from the queue that a nested run of the main loop is to go on with. */
  const requests: (() => Promise<void>)[] = [];
  const makeRequests = async (): Promise<boolean> => {
    requests.push(...state.mainRequests.splice(0));
    for (let left = requests.length; left > 0; left--) await requests.shift()?.();
    return true;
  };
  const dates = ctx.late.dates.get();
  return {
    context: ctx,
    threadIdentity,
    /** The methods that need every Foundation class to exist. */
    installConveniences: () => installConveniences(ctx),
    predicates,
    /** The value of a plain NSNumber; a decimal number has a layout of its own. */
    archiveNumber: (pointer: number) =>
      ctx.late.decimals.get().isDecimal(pointer) ? undefined : state.numbers.get(pointer),
    archiveDate: dates.referenceTime,
    archiveEntries: h.entries,
    setArchivedNumber: (pointer: number, value: boolean | number | bigint) => {
      state.numbers.set(pointer, value);
    },
    setArchivedDate: dates.setReferenceTime,
    property: h.property,
    plist: h.plist,
    formatted: h.formatted,
    description: h.description,
    described: h.described,
    unbox: h.unbox,
    get: h.get,
    singleton: (name: string) => h.singleton(name)(),
    dictionary: h.dictionary,
    number: h.number,
    associated: h.associated,
    newUUID: h.newUUID,
    uuidString: h.uuidString,
    loopSources,
    operationsChanged: (self: number) => operations.changed(self),
    pending: () =>
      state.mainRequests.length + requests.length + loopSources.pending() + operations.pending(),
    /** Runs the operations of the main queue that are ready; true when there was one. */
    pumpOperations: () => operations.pump(true),
    /** Whether the main queue has an operation that was not looked at yet. */
    hasMainOperation: () => operations.hasMain(),
    /** Makes the callbacks queued so far, those a nested run of the loop interrupted first. */
    pumpRequests: (): Eventually<boolean> =>
      state.mainRequests.length + requests.length > 0 && makeRequests(),
    hasRequest: () => state.mainRequests.length + requests.length > 0,
  };
}
