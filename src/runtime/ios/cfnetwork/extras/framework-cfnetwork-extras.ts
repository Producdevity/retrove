import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import {
  extrasHost,
  type ExtrasHost,
  type Functions,
} from "../../foundation/core-foundation-extras/extras-host";
import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { GuestContext } from "../../foundation/core-foundation/guest-context";
import { Argument } from "../../foundation/core-foundation/types";
import { parseListing } from "./ftp-listing";

const { First, Second, Third, Fourth } = Argument;
const DIAGNOSTIC_CLASS = "CFNetDiagnostic";
/** CFNetDiagnosticStatusValues. */
const Diagnostic = { Error: -66_560, Down: -66_557 } as const;
const OFFLINE = "You are not connected to the Internet.";
const NETWORK_ERRORS = "kCFErrorDomainCFNetwork";
/** kCFErrorPACFileError. */
const PROXY_FILE_ERROR = 308;

function listingFunctions({ cf }: ExtrasHost): Functions {
  return {
    _CFFTPCreateParsedResourceListing: (a) => {
      const output = a(Fourth);
      if (allocatorDenied(cf, a(First))) return -1;
      const { consumed, entry } = parseListing(cf.cpu.read(a(Second), a(Third)), Date.now());
      const values = entry && {
        kCFFTPResourceName: entry.name,
        kCFFTPResourceType: entry.type,
        kCFFTPResourceSize: entry.size,
        kCFFTPResourceModDate: entry.modified,
        ...(entry.mode === undefined ? {} : { kCFFTPResourceMode: entry.mode }),
        ...(entry.owner === undefined ? {} : { kCFFTPResourceOwner: entry.owner }),
        ...(entry.group === undefined ? {} : { kCFFTPResourceGroup: entry.group }),
        ...(entry.link === undefined ? {} : { kCFFTPResourceLink: entry.link }),
      };
      if (output) cf.write(output, values ? cf.retain(cf.foundation.property(values)) : 0);
      return consumed;
    },
  };
}

/** CFNetDiagnostic, which finds the device offline as every connection does. */
function diagnosticFunctions({ cf }: ExtrasHost): Functions {
  const kind = cf.hostClass(DIAGNOSTIC_CLASS, "NSObject");
  const create = (allocator: number): number =>
    allocatorDenied(cf, allocator) ? 0 : cf.alloc(kind);
  return {
    _CFNetDiagnosticCreateWithStreams: (a) => create(a(First)),
    _CFNetDiagnosticCreateWithURL: (a) => create(a(First)),
    // The name is for a window that would show the problem, which iOS does not have.
    _CFNetDiagnosticSetName: () => undefined,
    _CFNetDiagnosticDiagnoseProblemInteractively: () => Diagnostic.Error,
    _CFNetDiagnosticCopyNetworkStatusPassively: (a) => {
      if (a(Second)) cf.write(a(Second), cf.makeString(OFFLINE));
      return Diagnostic.Down;
    },
  };
}

/** Proxy scripts: one at a URL cannot be downloaded, and the text of one is not run. */
function proxyFunctions({ cf, functions, sources }: ExtrasHost): Functions {
  const execute =
    (answer: () => Promise<{ proxies: number; error: number }>) =>
    async (a: (index: number) => number): Promise<number> => {
      const callback = a(Third);
      const context = await GuestContext.copy(cf, a(Fourth));
      const source = sources.createHost(async () => {
        await sources.invalidate(source);
        const { proxies, error } = await answer();
        try {
          if (callback) await cf.callGuest(callback, [context.info, proxies, error]);
        } finally {
          for (const object of [proxies, error]) if (object) await cf.release(object);
          await context.release();
        }
      });
      sources.signal(source);
      return source;
    };
  const error = async (): Promise<number> => {
    const domain = cf.autorelease(cf.makeString(NETWORK_ERRORS));
    const words = [0, domain, PROXY_FILE_ERROR, 0];
    return Number((await functions["_CFErrorCreate"]?.((index) => words[index] ?? 0)) ?? 0);
  };
  const direct = functions["_CFNetworkCopyProxiesForAutoConfigurationScript"];
  return {
    _CFNetworkExecuteProxyAutoConfigurationScript: execute(async () => ({
      proxies: Number((await direct?.(() => 0)) ?? 0),
      error: 0,
    })),
    _CFNetworkExecuteProxyAutoConfigurationURL: execute(async () => ({
      proxies: 0,
      error: await error(),
    })),
  };
}

/** The parts of CFNetwork few apps use: FTP listings, diagnostics and proxy scripts. */
export function install(framework: FrameworkHost): FrameworkExports {
  const host = extrasHost(framework);
  return {
    functions: {
      ...listingFunctions(host),
      ...diagnosticFunctions(host),
      ...proxyFunctions(host),
    },
  };
}
