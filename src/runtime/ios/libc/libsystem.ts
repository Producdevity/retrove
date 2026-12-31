import type { ErrnoAddress } from "./bsd-errno";
import { defaultRuneLocale, stringImports } from "./strings";
import { formatImports } from "./format-imports";
import { read32, write32, type GuestMemory, type Heap } from "../../memory/guest-memory";
import type { BacktraceImage } from "./backtrace";
import { backtraceImports } from "./backtrace";
import { calendarImports } from "./calendar";
import { commonLibcImports } from "./common-imports";
import type { SymbolResolver } from "./dl-imports";
import { commonCryptoData } from "../crypto/data";
import { libcData } from "./libc-data";
import { darwinAlgorithms } from "./darwin-algorithms";
import { darwinSystem } from "./darwin-system";
import { fenvData } from "./fenv";
import { TASK_PORT } from "./mach/constants";
import type { MachThreads } from "./mach-imports";
import { guestSignals, type GuestSignals } from "./signals/signals";
import { PAGE_BYTES } from "./darwin-memory";
import { dynamicLoaderImports, type LoaderImage } from "./dynamic-loader";
import { fileImports, type FileImports } from "./files";
import type { BundleArchive, DescriptorDevice, DiagnosticSink } from "./files/types";
import type { ScanFiles } from "./scan";
import { guestZlibStreams } from "./guest-zlib";
import type { HostGate } from "../objc/runtime-types";
import { gzipImports } from "./gzip";
import { zlibInfoImports } from "./zlib-info";
import { localeObjectImports, localeVariants } from "./locale-functions";
import { LoopbackSocket } from "./loopback-network";
import { networkImports, type DescriptorTable } from "./network";
import { networkNameImports } from "./network-names";
import { scanImports } from "./scan";
import { anonymousMappings, virtualMemoryImports } from "./vm";
import { allocationImports, byteImports, stringBlockImports } from "./system/memory-imports";
import { errorImports } from "./system/error-imports";
import { localeImports } from "./system/locale-imports";
import { atomicImports, lifecycleImports } from "./system/process-imports";
import { posixImports } from "./system/posix-imports";
import { timeImports } from "./system/time-imports";
import { extraLibcImports, type ExtraServices } from "./libc-extras";
import { streamLockImports } from "./stream-locks";
import type { CallGuest, Finalizer, SystemCpu, SystemImport } from "./system/types";
import type { GuestArguments } from "../objc/host";
import type { GuestImport } from "./guest-imports";

export type { CallGuest, Finalizer, SystemCpu, SystemImport } from "./system/types";

const STACK_GUARD_MASK = 0xffffff00;
const IPV6_BYTES = 16;

export interface SystemImports {
  readonly data: Map<string, number>;
  readonly funcs: Record<string, SystemImport>;
  readonly finalizers: Finalizer[];
  readonly symbols: SymbolResolver;
  readonly setMetadata: FileImports["setMetadata"];
  readonly protection: FileImports["protection"];
  readonly readFile: FileImports["readFile"];
  readonly replaceFile: FileImports["replaceFile"];
  readonly identifyFile: FileImports["identifyFile"];
  readonly replaceFiles: FileImports["replaceFiles"];
  readonly device: (descriptor: number) => DescriptorDevice | undefined;
  readonly openFiles: FileImports["openFiles"];
  readonly closeFiles: FileImports["closeFiles"];
  readonly signals: GuestSignals | undefined;
}

function guestWord(
  cpu: GuestMemory,
  heap: Heap,
  data: Map<string, number>,
  name: string,
  value: number,
): number {
  const pointer = heap.zero(Uint32Array.BYTES_PER_ELEMENT);
  write32(cpu, pointer, value);
  data.set(name, pointer);
  return pointer;
}

function fileServices(files: FileImports) {
  return {
    setMetadata: (...args: Parameters<FileImports["setMetadata"]>) => files.setMetadata(...args),
    protection: (path: string) => files.protection(path),
    readFile: (path: string) => files.readFile(path),
    identifyFile: (path: string, create: boolean) => files.identifyFile(path, create),
    replaceFiles: (...args: Parameters<FileImports["replaceFiles"]>) => files.replaceFiles(...args),
    replaceFile: (path: string, bytes: Uint8Array) => files.replaceFile(path, bytes),
    device: (descriptor: number) => files.descriptors.get(descriptor)?.device,
    openFiles: () => files.openFiles(),
    closeFiles: () => files.closeFiles(),
  };
}

function socketTable(files: FileImports): DescriptorTable {
  return {
    get(fd) {
      const file = files.descriptors.get(fd);
      if (!file) return undefined;
      return {
        ...(file.device instanceof LoopbackSocket ? { device: file.device } : {}),
        ...(file.device ? { readiness: file.device } : {}),
        ...(file.nonblocking === undefined ? {} : { nonblocking: file.nonblocking }),
      };
    },
    setNonblocking(fd, nonblocking) {
      const file = files.descriptors.get(fd);
      if (file) file.nonblocking = nonblocking;
    },
    exists: (fd) => files.descriptors.exists(fd),
    install: (device) => files.descriptors.install(device),
    close: (fd) => files.descriptors.close(fd),
  };
}

function scanFiles(cpu: GuestMemory, files: FileImports, data: Map<string, number>): ScanFiles {
  const call = async (name: string, a: GuestArguments): Promise<unknown> => files[name]?.(a);
  const count = async (name: string, a: GuestArguments): Promise<number> => {
    const value = await call(name, a);
    if (typeof value !== "number") throw new Error(`Guest ${name} returned no count`);
    return value;
  };
  return {
    _ftell: (a) => count("_ftell", a),
    _fread: (a) => count("_fread", a),
    _fseek: (a) => call("_fseek", a),
    stdin: () => read32(cpu, data.get("___stdinp") ?? 0),
  };
}

const executablePath = (ipa: BundleArchive): string => `/${ipa.executablePath ?? ""}`;

function executableName(ipa: BundleArchive): string | undefined {
  const name = ipa.info?.CFBundleExecutable;
  return typeof name === "string" ? name : undefined;
}

/** Sockets and name lookups, which report resolver failures through the guest's h_errno. */
function networkServices(
  cpu: SystemCpu,
  heap: Heap,
  errno: ErrnoAddress,
  files: FileImports,
  data: ReadonlyMap<string, number>,
): Record<string, GuestImport> {
  const hostError = data.get("_h_errno");
  if (hostError === undefined) throw new Error("Missing guest data _h_errno");
  return {
    ...networkImports(cpu, heap, errno, socketTable(files), (code) => {
      write32(cpu, hostError, code);
    }),
    ...networkNameImports(cpu, heap, {
      hostError,
      writeBytes: (fd, bytes) => files.writeBytes(fd, bytes),
    }),
  };
}

function installData(cpu: SystemCpu, heap: Heap, data: Map<string, number>): void {
  const guard = crypto.getRandomValues(new Uint32Array(1));
  guestWord(cpu, heap, data, "___stack_chk_guard", (guard[0] ?? 0) & STACK_GUARD_MASK);
  guestWord(cpu, heap, data, "_mach_task_self_", TASK_PORT);
  guestWord(cpu, heap, data, "_vm_page_size", PAGE_BYTES);
  guestWord(cpu, heap, data, "_vm_page_mask", PAGE_BYTES - 1);
  guestWord(cpu, heap, data, "_vm_page_shift", Math.log2(PAGE_BYTES));
  data.set("__DefaultRuneLocale", defaultRuneLocale(cpu, heap));
  for (const [name, address] of staticData(cpu, heap)) data.set(name, address);
}

function formatSink(files: FileImports, ownFiles: Record<string, GuestImport>) {
  return {
    writeBytes: (fd: number, bytes: Uint8Array) => files.writeBytes(fd, bytes),
    _fwrite: async (a: GuestArguments): Promise<number> => {
      const written = await ownFiles._fwrite?.(a);
      if (typeof written !== "number") throw new Error("Guest fwrite returned a non-number");
      return written;
    },
  };
}

/** The libSystem C runtime imports one guest app resolves against. */
function staticData(cpu: SystemCpu, heap: Heap): ReadonlyMap<string, number> {
  const loopback = heap.zero(IPV6_BYTES);
  cpu.write(loopback + IPV6_BYTES - 1, Uint8Array.of(1));
  return new Map([
    ...libcData(cpu, heap),
    ...fenvData(cpu, heap),
    ...commonCryptoData(cpu, heap),
    ["_in6addr_any", heap.zero(IPV6_BYTES)],
    ["_in6addr_loopback", loopback],
  ]);
}

function extraServices(
  files: FileImports,
  ipa: BundleArchive,
  data: ReadonlyMap<string, number>,
  diagnostic: DiagnosticSink | undefined,
  log: (message: string) => void,
): ExtraServices {
  return {
    data,
    programName: () => executableName(ipa) ?? "app",
    writeBytes: (fd, bytes) => files.writeBytes(fd, bytes),
    log: (message) => (diagnostic ? diagnostic("debug", "guest-output", message) : log(message)),
  };
}

/** Darwin's memmove and memcpy share one overlap-safe implementation. */
function aliasMoves(funcs: Record<string, SystemImport>): void {
  const copy = funcs._memcpy;
  const checkedCopy = funcs.___memcpy_chk;
  if (copy) funcs._memmove = copy;
  if (checkedCopy) funcs.___memmove_chk = checkedCopy;
}

export function systemImports(
  cpu: SystemCpu,
  heap: Heap,
  ipa: BundleArchive,
  log: (message: string) => void,
  threadID: () => number = () => 1,
  diagnostic: DiagnosticSink | undefined,
  missingAsset: ((path: string) => void) | undefined,
  hostGate: HostGate,
  callGuest: CallGuest,
  image?: BacktraceImage & LoaderImage,
  threadExists: (id: number) => boolean = (id) => id === threadID(),
  machThreads?: MachThreads,
): SystemImports {
  const data = new Map<string, number>();
  const ownErrno = machThreads ? 0 : heap.zero(Uint32Array.BYTES_PER_ELEMENT);
  const errno: ErrnoAddress = () => machThreads?.control.errno() ?? ownErrno;
  installData(cpu, heap, data);
  const locale = localeImports(cpu, heap);
  const files = fileImports(
    cpu,
    ipa,
    heap,
    errno,
    log,
    undefined,
    diagnostic,
    missingAsset,
    data,
    callGuest,
  );
  const finalizers: Finalizer[] = [];
  const symbols: SymbolResolver = { resolve: undefined };
  const ownFiles: Record<string, GuestImport> = files;
  const formatFiles = formatSink(files, ownFiles);
  const memory = virtualMemoryImports(cpu, errno);
  const posixFiles = {
    mappings: anonymousMappings(memory),
    descriptorExists: (fd: number) => files.descriptors.exists(fd),
    programName: executableName(ipa) ?? "",
    machThreads,
  };
  const signals = machThreads && guestSignals(machThreads.cpu, machThreads.control, hostGate);
  const funcs: Record<string, SystemImport> = {
    ...memory,
    ...darwinSystem(cpu, heap, errno, executablePath(ipa)),
    ...darwinAlgorithms(cpu, callGuest),
    ...scanImports(cpu, heap, scanFiles(cpu, files, data)),
    ...backtraceImports(cpu, heap, errno, image, executableName(ipa), (fd, bytes) =>
      files.writeBytes(fd, bytes),
    ),
    ...dynamicLoaderImports(cpu, heap, callGuest, image, executablePath(ipa)),
    ...networkServices(cpu, heap, errno, files, data),
    ...calendarImports(cpu, heap, errno, threadID),
    ...allocationImports(cpu, heap, (message) =>
      diagnostic ? diagnostic("warn", "malloc", message) : log(message),
    ),
    ...errorImports(cpu, heap, errno, files),
    ...byteImports(cpu),
    ...stringImports(cpu, errno),
    ...guestZlibStreams(cpu, heap, hostGate),
    ...zlibInfoImports(heap),
    ...gzipImports(cpu, heap, errno, files),
    ...stringBlockImports(cpu, heap),
    ...posixImports({ cpu, heap, errno, callGuest, threadID, threadExists, ...posixFiles }),
    ...signals?.funcs,
    ...locale,
    ...atomicImports(cpu),
    ...timeImports(cpu),
    ...lifecycleImports(threadID, finalizers, cpu),
    ...commonLibcImports(cpu, heap, errno, finalizers, symbols),
    ...formatImports(cpu, heap, errno, formatFiles, log),
    ...extraLibcImports(cpu, heap, errno, extraServices(files, ipa, data, diagnostic, log)),
    ...streamLockImports(threadID),
    ...ownFiles,
  };
  aliasMoves(funcs);
  Object.assign(funcs, localeVariants(funcs), localeObjectImports(cpu, heap, errno));
  return { data, funcs, finalizers, symbols, signals, ...fileServices(files) };
}
