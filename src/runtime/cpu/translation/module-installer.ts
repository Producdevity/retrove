import type { CodeBudget } from "./code-budget";
import type { GuestPages } from "./guest-pages";
import {
  compileTranslation,
  i32Global,
  installTranslation,
  instantiateTranslation,
  instantiateTranslationNow,
  setExport,
  writeLabels,
  type Instantiated,
  type TranslationImports,
} from "./install";
import type { LabelAreas } from "./label-areas";
import type { StateLayout } from "./layout";
import { missingFunction } from "./missing-function";
import type { CompiledModule, TierOptions } from "./tier-options";
import type { TierStatistics } from "./tier-statistics";
import { labelBlockBytes, runJob, type TranslationJob } from "./translation-job";
import type { TranslatedFunction, Translation } from "./translation-types";
import { countCompiled } from "../../diagnostics/compiled-code";
import type { TableSlots } from "./table-slots";
import type { Translator } from "./translator";

export interface InstalledModule {
  readonly translation: Pick<Translation, "functions">;
  /** Function table slot of each translated function, in order. */
  readonly slots: readonly number[];
  /** Wasm bytes counted against the budget, and the label block with its requested size. */
  readonly bytes: number;
  readonly labels: number;
  readonly labelBytes: number;
}
/** A module whose one function is in no table; `free` gives back its label block. */
export interface LoneModule {
  readonly run: unknown;
  readonly free: () => void;
}
interface InstallerParts {
  readonly memory: WebAssembly.Memory;
  readonly table: WebAssembly.Table;
  readonly slots: TableSlots;
  readonly pages: GuestPages;
  readonly layout: () => StateLayout;
  readonly labels: LabelAreas;
  readonly budget: CodeBudget;
  readonly statistics: TierStatistics;
  readonly translator: Translator;
  /** The module sink and `env.host` handler. */
  readonly options: Pick<TierOptions, "modules" | "host">;
}
const noHost = (): number => 0;

/** A module another thread translated and compiled from one of this tier's jobs. */
export interface ForeignModule {
  readonly module: WebAssembly.Module;
  readonly functions: readonly TranslatedFunction[];
  readonly wasmBytes: number;
  readonly unsupported: number;
  /** Milliseconds the other thread spent translating and compiling it. */
  readonly translateMs: number;
  readonly compileMs: number;
}
/** Turns jobs into installed functions: translation, a label block, compilation and table slots. */
export class ModuleInstaller {
  readonly #arena: WebAssembly.Global;
  readonly #state: WebAssembly.Global;
  /** Modules compiled for execution workers whose table slots still hold `#missing`, by slot. */
  readonly #deferred = new Map<number, CompiledModule>();
  #missing: WebAssembly.ExportValue | undefined;
  constructor(private readonly parts: InstallerParts) {
    this.#arena = i32Global(parts.pages.arena);
    this.#state = i32Global(parts.pages.mainState);
    parts.statistics.translator = parts.translator.kind;
  }
  #env(labels: number): TranslationImports {
    const { memory, table } = this.parts;
    return {
      memory,
      table,
      arena: this.#arena,
      labels: i32Global(labels),
      state: this.#state,
      host: this.parts.options.host ?? noHost,
    };
  }
  #imports(translation: Pick<Translation, "functions">): {
    block: number;
    labelBytes: number;
    imports: TranslationImports;
  } {
    const labelBytes = labelBlockBytes(translation),
      block = this.parts.labels.allocate(labelBytes);
    if (block === undefined) throw new Error("Translated label area is full.");
    return { block, labelBytes, imports: this.#env(block) };
  }
  #install(
    translation: Translation,
    compiled: Instantiated,
    { block, labelBytes }: { block: number; labelBytes: number },
  ): InstalledModule {
    const { table, pages, budget } = this.parts,
      modules = this.parts.options.modules,
      bytes = translation.wasm.length;
    budget.add(bytes);
    const slots = this.parts.slots.take(translation.functions.length);
    installTranslation(table, slots, pages.bytes, compiled.exports, translation, block);
    modules?.record({
      module: compiled.module,
      labels: block,
      slots,
      exports: translation.functions.map((translated) => translated.exportName),
    });
    return { translation, slots, bytes, labels: block, labelBytes };
  }
  /** The function an unfilled or armed table slot holds; see `missingFunction`. */
  get missing(): WebAssembly.ExportValue {
    this.#missing ??= missingFunction(this.#env(0), this.parts.layout(), this.parts.pages.shared);
    return this.#missing;
  }
  /** Forgets a dropped module that was never instantiated here. */
  forget(slots: readonly number[]): void {
    for (const slot of slots) this.#deferred.delete(slot);
  }
  /** Frees every table entry and label block; other threads first stop running modules that use them. */
  reset(): void {
    this.#deferred.clear();
    this.parts.options.modules?.flush();
    const { table, labels } = this.parts;
    for (let slot = 0; slot < table.length; slot++) table.set(slot, null);
    labels.reset();
  }
  /** Translates on the worker and compiles off the main thread; undefined when `current` turns false. */
  async compile(job: TranslationJob, current: () => boolean): Promise<InstalledModule | undefined> {
    const statistics = this.parts.statistics,
      { translation, elapsedMs, cached } = await this.parts.translator.translate(job);
    statistics.translateMs += elapsedMs;
    if (cached) statistics.cachedModules++;
    statistics.unsupported += translation.statistics.unsupported;
    const { labels } = this.parts,
      resets = labels.resets,
      label = this.#imports(translation);
    const compiled = await instantiateTranslation(translation, label.imports, statistics);
    if (current()) return this.#install(translation, compiled, label);
    if (labels.resets === resets) labels.free(label.block, label.labelBytes);
    return undefined;
  }
  /**
   * Translates and compiles on the calling thread. With `forWorker` and execution workers on, the
   * module is only compiled and handed to the module sink: the main thread instantiates it when
   * it first enters one of its slots, which hold the missing-code function until then.
   */
  now(job: TranslationJob, forWorker = false): InstalledModule {
    const statistics = this.parts.statistics,
      { translation, elapsedMs } = runJob(job, (address) => this.parts.pages.word(address));
    statistics.translateMs += elapsedMs;
    statistics.unsupported += translation.statistics.unsupported;
    const label = this.#imports(translation);
    if (forWorker && this.parts.options.modules)
      return this.#defer(
        translation,
        translation.wasm.length,
        compileTranslation(translation, statistics),
        label,
      );
    return this.#install(
      translation,
      instantiateTranslationNow(translation, label.imports, statistics),
      label,
    );
  }
  /** Translates `job`, whose function only the caller runs. */
  alone(job: TranslationJob): LoneModule {
    const { statistics, pages, labels, budget } = this.parts,
      { translation } = runJob(job, (address) => pages.word(address)),
      { block, labelBytes, imports } = this.#imports(translation),
      { exports } = instantiateTranslationNow(translation, imports, statistics),
      { resets } = labels,
      bytes = translation.wasm.length;
    writeLabels(pages.bytes, translation, block);
    budget.add(bytes);
    return {
      run: exports[translation.functions[0]?.exportName ?? ""],
      free: () => {
        budget.remove(bytes);
        statistics.wasmBytes -= bytes;
        if (labels.resets === resets) labels.free(block, labelBytes);
      },
    };
  }
  /** Records a module an execution worker compiled; like `now` for workers, without the work. */
  adopt(foreign: ForeignModule): InstalledModule {
    const statistics = this.parts.statistics;
    statistics.workerModules++;
    statistics.workerTranslateMs += foreign.translateMs + foreign.compileMs;
    statistics.unsupported += foreign.unsupported;
    statistics.wasmBytes += foreign.wasmBytes;
    countCompiled(foreign.wasmBytes);
    return this.#defer(foreign, foreign.wasmBytes, foreign.module, this.#imports(foreign));
  }
  #defer(
    translation: Pick<Translation, "functions">,
    bytes: number,
    module: WebAssembly.Module,
    { block, labelBytes }: { block: number; labelBytes: number },
  ): InstalledModule {
    const { table, pages, budget, statistics } = this.parts;
    budget.add(bytes);
    const slots = this.parts.slots.take(translation.functions.length),
      { missing } = this;
    writeLabels(pages.bytes, translation, block);
    for (const slot of slots) table.set(slot, missing);
    const compiled = {
      module,
      labels: block,
      slots,
      exports: translation.functions.map((translated) => translated.exportName),
    };
    for (const slot of slots) this.#deferred.set(slot, compiled);
    this.parts.options.modules?.record(compiled);
    statistics.deferredModules++;
    return { translation, slots, bytes, labels: block, labelBytes };
  }
  /** Instantiates the deferred module owning table slot `entry - 1` on this thread; returns `entry`. */
  materialize(entry: number): number {
    const compiled = this.#deferred.get(entry - 1);
    if (!compiled) return entry;
    const { exports } = new WebAssembly.Instance(compiled.module, {
      env: this.#env(compiled.labels),
    });
    compiled.slots.forEach((owned, offset) => {
      this.#deferred.delete(owned);
      setExport(this.parts.table, owned, exports, compiled.exports[offset] ?? "");
    });
    this.parts.statistics.materializedModules++;
    return entry;
  }
}
