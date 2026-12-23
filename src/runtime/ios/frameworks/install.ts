import { DownloadError } from "../../../pwa/kept-files";
import type { ObjcCore } from "../objc/core";
import type { GuestFunctions } from "../objc/runtime-functions";
import { constantString } from "../objc/exported-data";
import { WORD_BYTES } from "../abi/scalars";
import { demandedFrameworks, frameworksWithClass } from "./catalog";
import { download } from "./download";
import type { DemandedFramework, FrameworkExports, FrameworkHost } from "./framework";

/** Loads frameworks outside the main bundle and adds them to the runtime, each one once. */
export class DemandedFrameworks {
  readonly #installed = new Map<string, Promise<void>>();
  readonly #ready = new Set<string>();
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
        this.#ready.add(framework.name);
      });
      this.#installed.set(framework.name, installed);
      installed.catch(() => this.#installed.delete(framework.name));
    }
    return installed;
  }

  /**
   * Installs frameworks for a lookup by name at run time. Without its download a framework is not
   * on this system, which the lookup answers with nothing.
   */
  async #installFor(name: string, frameworks: readonly DemandedFramework[]): Promise<void> {
    try {
      await this.install(frameworks);
    } catch (error) {
      if (!(error instanceof DownloadError)) throw error;
      const { diagnostic } = this.core.options;
      diagnostic("warn", "guest", `${name} is not found`, error.message);
    }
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
    return this.#installFor(name, frameworks).then(known);
  }
  /** Loads what exports a symbol that is not there yet; undefined when nothing more does. */
  loadSymbol(symbol: string): Promise<void> | undefined {
    const frameworks = demandedFrameworks([{ name: symbol, library: null }]).filter(
      ({ name }) => !this.#ready.has(name),
    );
    return frameworks.length ? this.#installFor(symbol, frameworks) : undefined;
  }
  /** A function that a loaded framework exports. */
  findFunction(symbol: string): GuestFunctions[string] | undefined {
    for (const { functions } of this.#exports)
      if (functions && Object.hasOwn(functions, symbol)) return functions[symbol];
    return undefined;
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
