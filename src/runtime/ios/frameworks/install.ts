import { DownloadError } from "../../../pwa/kept-files";
import type { ObjcCore } from "../objc/core";
import type { GuestFunctions } from "../objc/runtime-functions";
import { constantString } from "../objc/exported-data";
import { WORD_BYTES } from "../abi/scalars";
import { frameworksWithClass } from "./catalog";
import type {
  DemandedFramework,
  FrameworkExports,
  FrameworkHost,
  FrameworkModule,
} from "./framework";

async function download({ name, load }: DemandedFramework): Promise<FrameworkModule> {
  try {
    return await load();
  } catch (cause) {
    throw new DownloadError(
      `Could not download ${name}, which this app needs. Check your connection, then try again.`,
      { cause },
    );
  }
}

/** Loads frameworks outside the main bundle and adds them to the runtime, each one once. */
export class DemandedFrameworks {
  readonly #installed = new Map<string, Promise<void>>();
  readonly #exports: FrameworkExports[] = [];
  readonly #slots = new Map<string, number>();

  constructor(
    private readonly core: ObjcCore,
    private readonly host: () => FrameworkHost,
    /** Where the exported functions go. */
    private readonly functions: GuestFunctions,
  ) {}

  async install(frameworks: readonly DemandedFramework[]): Promise<void> {
    await Promise.all(frameworks.map((framework) => this.#installOnce(framework)));
  }
  #installOnce(framework: DemandedFramework): Promise<void> {
    let installed = this.#installed.get(framework.name);
    if (!installed) {
      installed = download(framework).then(({ install }) => {
        const exported = install(this.host());
        this.#exports.push(exported);
        Object.assign(this.functions, exported.functions);
      });
      this.#installed.set(framework.name, installed);
      installed.catch(() => this.#installed.delete(framework.name));
    }
    return installed;
  }

  /** The class of this name after loading what has it, or 0. */
  classNamed(name: string): number | Promise<number> {
    const { names, classes } = this.core.registry;
    const known = (): number => {
      const pointer = names.get(name) ?? 0;
      return classes.get(pointer)?.supported ? pointer : 0;
    };
    const found = known();
    if (found) return found;
    const frameworks = frameworksWithClass(name);
    if (!frameworks.length) return 0;
    return this.install(frameworks).then(known);
  }

  /** The guest address of a constant that a loaded framework exports. */
  resolveData(symbol: string): number | undefined {
    for (const { strings, data } of this.#exports) {
      const text = strings?.get(symbol);
      if (text !== undefined) return this.#stringSlot(symbol, text);
      const address = data?.(symbol);
      if (address !== undefined) return address;
    }
    return undefined;
  }
  /** Every constant with an address of its own that the loaded frameworks list. */
  stringNames(): string[] {
    return this.#exports.flatMap(({ strings }) => [...(strings?.keys() ?? [])]);
  }
  #stringSlot(symbol: string, text: string): number {
    let slot = this.#slots.get(symbol);
    if (slot === undefined) {
      slot = this.core.memory.zero(WORD_BYTES);
      this.core.memory.write(slot, constantString(this.core, text));
      this.#slots.set(symbol, slot);
    }
    return slot;
  }
}
