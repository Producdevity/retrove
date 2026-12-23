import type { DescriptorDevice } from "../../libc/files/types";
import { WORD_BYTES } from "../../abi/scalars";
import type { LoopSource } from "../loop-sources";
import type { RunLoopSources } from "../run-loop-sources";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

/** What an idle turn finds, without an array of its own. */
const NONE: readonly never[] = [];

const CLASS = "CFFileDescriptor";
const BOOLEAN_MASK = 0xff;
/** CFFileDescriptorCallBackTypes. */
const CallBack = { Read: 1, Write: 2 } as const;
const CallBacks = [CallBack.Read, CallBack.Write] as const;
const Context = { Info: 1, Retain: 2, Release: 3 } as const;
const CONTEXT_WORDS = 5;

type Host = Pick<
  CoreFoundationHost,
  | "hostClass"
  | "method"
  | "alloc"
  | "destroy"
  | "retain"
  | "release"
  | "read"
  | "write"
  | "callGuest"
>;
export interface DescriptorServices {
  readonly exists: (fd: number) => Promise<boolean>;
  /** What a descriptor that is not a file reads from and writes to. */
  readonly device: (fd: number) => DescriptorDevice | undefined;
  readonly close: (fd: number) => Promise<unknown>;
  readonly sources: Pick<RunLoopSources, "createHost" | "contains" | "signal" | "invalidate">;
}
interface Watched {
  readonly fd: number;
  readonly closes: boolean;
  readonly callout: number;
  readonly context: readonly number[];
  /** Callback types that are waiting for their one call. */
  enabled: number;
  source: number;
  valid: boolean;
}

/** Descriptors a run loop watches; each enabled callback runs once and has to be enabled again. */
class FileDescriptors implements LoopSource {
  readonly #watched = new Map<number, Watched>();
  readonly #class: number;
  constructor(
    private readonly host: Host,
    private readonly services: DescriptorServices,
  ) {
    this.#class = host.hostClass(CLASS, "NSObject");
    host.method(CLASS, false, "dealloc", async (self) => {
      await this.invalidate(self);
      this.#watched.delete(self);
      host.destroy(self);
    });
  }
  get(self: number): Watched | undefined {
    return this.#watched.get(self);
  }
  async create(fd: number, closes: boolean, callout: number, context: number): Promise<number> {
    if (!callout || !(await this.services.exists(fd))) return 0;
    const { host } = this;
    const words = Array.from({ length: CONTEXT_WORDS }, (_, index) =>
      context ? host.read(context + index * WORD_BYTES) : 0,
    );
    const retain = words[Context.Retain],
      info = words[Context.Info] ?? 0;
    if (retain && info) words[Context.Info] = await host.callGuest(retain, [info]);
    const self = host.alloc(this.#class);
    this.#watched.set(self, {
      fd,
      closes,
      callout,
      context: words,
      enabled: 0,
      source: 0,
      valid: true,
    });
    return self;
  }
  /** The descriptor's one run loop source, retained for the caller. */
  source(self: number): number {
    const watched = this.#watched.get(self);
    if (!watched?.valid) return 0;
    watched.source ||= this.services.sources.createHost(() => this.#deliver(self));
    return this.host.retain(watched.source);
  }
  async invalidate(self: number): Promise<void> {
    const watched = this.#watched.get(self);
    if (!watched?.valid) return;
    watched.valid = false;
    watched.enabled = 0;
    if (watched.source) {
      await this.services.sources.invalidate(watched.source);
      await this.host.release(watched.source);
      watched.source = 0;
    }
    if (watched.closes) await this.services.close(watched.fd);
    const release = watched.context[Context.Release],
      info = watched.context[Context.Info] ?? 0;
    if (release && info) await this.host.callGuest(release, [info]);
  }
  #due({ fd, enabled }: Watched): number | undefined {
    const device = this.services.device(fd);
    return CallBacks.find(
      (type) =>
        enabled & type &&
        ((type === CallBack.Read ? device?.readable?.() : device?.writable?.()) ?? true),
    );
  }
  #scheduled(loop: number, mode: string): readonly Watched[] {
    if (!this.#watched.size) return NONE;
    return [...this.#watched.values()].filter(
      ({ source, enabled }) =>
        source && enabled && this.services.sources.contains(loop, source, mode),
    );
  }
  async #deliver(self: number): Promise<void> {
    const watched = this.#watched.get(self);
    const type = watched?.valid ? this.#due(watched) : undefined;
    if (!watched || type === undefined) return;
    watched.enabled &= ~type;
    this.host.retain(self);
    try {
      await this.host.callGuest(watched.callout, [self, type, watched.context[Context.Info] ?? 0]);
    } finally {
      await this.host.release(self);
    }
  }
  pump(loop: number, mode: string): boolean {
    for (const watched of this.#scheduled(loop, mode))
      if (this.#due(watched) !== undefined) this.services.sources.signal(watched.source);
    return false;
  }
  waiting(loop: number, mode: string): boolean {
    return this.#scheduled(loop, mode).length > 0;
  }
  ready(loop: number, mode: string): boolean {
    return this.#scheduled(loop, mode).some((watched) => this.#due(watched) !== undefined);
  }
  pending(): number {
    return [...this.#watched.values()].filter(
      (watched) => watched.source && this.#due(watched) !== undefined,
    ).length;
  }
}

/** CFFileDescriptor: run loop callbacks when a descriptor can be read or written. */
export function fileDescriptorFunctions(
  host: Host,
  services: DescriptorServices,
): { functions: Record<string, CoreFoundationFunction>; loopSource: LoopSource } {
  const descriptors = new FileDescriptors(host, services);
  const { First, Second, Third, Fourth, Fifth } = Argument;
  return {
    loopSource: descriptors,
    functions: {
      _CFFileDescriptorCreate: (a) =>
        descriptors.create(a(Second) | 0, Boolean(a(Third) & BOOLEAN_MASK), a(Fourth), a(Fifth)),
      _CFFileDescriptorGetNativeDescriptor: (a) => descriptors.get(a(First))?.fd ?? -1,
      _CFFileDescriptorIsValid: (a) => Number(descriptors.get(a(First))?.valid ?? false),
      _CFFileDescriptorInvalidate: (a) => descriptors.invalidate(a(First)),
      _CFFileDescriptorEnableCallBacks: (a) => {
        const watched = descriptors.get(a(First));
        if (watched?.valid) watched.enabled |= a(Second);
      },
      _CFFileDescriptorDisableCallBacks: (a) => {
        const watched = descriptors.get(a(First));
        if (watched) watched.enabled &= ~a(Second);
      },
      _CFFileDescriptorCreateRunLoopSource: (a) => descriptors.source(a(Second)),
      _CFFileDescriptorGetContext: (a) => {
        descriptors
          .get(a(First))
          ?.context.forEach((word, index) => host.write(a(Second) + index * WORD_BYTES, word));
      },
    },
  };
}
