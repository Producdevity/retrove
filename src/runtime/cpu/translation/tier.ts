import { MaxCodeBytes, PageBytes, type StateLayout } from "./layout";
import { runJob, type TranslationJob } from "./translation-job";
import { Translator } from "./translator";
import { ModuleInstaller, type ForeignModule, type InstalledModule } from "./module-installer";
import { demandAt, windowDemand } from "./code-range";
import { CodeWindows } from "./code-windows";
import { GuestPages } from "./guest-pages";
import { ForeignQueue, PageEntries, tierForeign, tierLayout } from "./foreign-pages";
import { discoverExecutable, functionAt, type Executable } from "./executable";
import { emptyStatistics, recordError, type TierStatistics } from "./tier-statistics";
import { collectBatch } from "./collect";
import { HotFunctions } from "./hot-functions";
import { ProfileRecorder } from "./translation-profile";
import { Batch, Coalesce, PROFILE_SAVE_MS } from "./tier-options";
import { LabelAreas } from "./label-areas";
import { AheadOfTime, AOT_HOT_ENTRIES, translationAheadEnabled } from "./aot";
import { TierJobs } from "./tier-jobs";
import { invalidateCode, unchanged } from "./invalidation";
import { CodeSpace, pageOf } from "./code-space";
import type { PlannedCode, TierModule, TierOptions } from "./tier-options";

export type { PlannedCode, TierModule, TierOptions } from "./tier-options";

const WORD_BYTES = 4;
export class TranslatedTier {
  readonly table = new WebAssembly.Table({ element: "anyfunc", initial: 0 });
  readonly pages: GuestPages;
  readonly statistics: TierStatistics = emptyStatistics();
  /** Guest PCs that must stay on the interpreter (host traps). */
  excluded: (pc: number) => boolean = () => false;
  /** Whether translated frames are on the stack (a host call running guest code): no code is dropped then. */
  codeOnStack: () => boolean = () => false;
  /** State block, tables and index addresses that translated code and the runner use. */
  layout: StateLayout;
  readonly #labels: LabelAreas;
  readonly #jobs: TierJobs;
  #aot: AheadOfTime | undefined;
  readonly #modules: ModuleInstaller;
  readonly #queued = new Set<number>();
  readonly #hot = new HotFunctions();
  readonly #aotHot = new HotFunctions(AOT_HOT_ENTRIES);
  readonly #code: CodeSpace;
  /** Profiled functions whose replay job is built but not installed yet. */
  readonly #planned = new Set<number>();
  readonly #replay: TranslationJob[] = [];
  readonly #profile: ProfileRecorder;
  readonly #options: TierOptions;
  readonly #foreignQueue = new ForeignQueue();
  /** Entries seen on each code page outside the executable, for pages translated on demand. */
  readonly #pageEntries = new PageEntries((start, end) => this.pages.snapshots(start, end));
  /** Windows into code that no listed function of a usual size covers. */
  readonly windows = new CodeWindows((pc) => this.entry(pc));
  #executable: Executable | undefined;
  #discovered = false;
  #working = false;
  #closed = false;
  readonly #word = (address: number): number | undefined => this.pages.word(address);
  /** Bumped when executable code is written or flushed, so in-flight jobs built from older bytes are dropped. */
  #epoch = 0;
  readonly #translator = new Translator((job) => runJob(job, this.#word));
  constructor(module: TierModule, options: TierOptions = {}) {
    this.#options = options;
    this.#profile = new ProfileRecorder(options.profile);
    const memory = module.getTciMemory();
    this.pages = new GuestPages(module, memory);
    this.layout = tierLayout(this.pages);
    this.#labels = new LabelAreas(this.pages.arena, this.pages.region);
    this.#code = new CodeSpace({
      table: this.table,
      view: () => this.pages.view,
      layout: () => this.layout,
      foreign: tierForeign(this.pages),
      labels: this.#labels,
      statistics: this.statistics,
      ...{ codeBudget: options.codeBudget, modules: options.modules },
      codeOnStack: () => this.codeOnStack(),
      dropped: (slots) => {
        this.#modules.forget(slots);
        this.windows.dropped(slots);
      },
      reclaim: options.reclaim && { trap: () => this.#modules.missing, tuning: options.reclaim },
    });
    this.#jobs = new TierJobs(
      () => this.layout,
      () => this.#executable,
      this.pages.shared,
      options.faults === true,
    );
    const { table, pages, statistics } = this,
      { slots, budget } = this.#code;
    this.#modules = new ModuleInstaller({
      ...{ memory, table, slots, pages, budget, statistics, options },
      layout: () => this.layout,
      labels: this.#labels,
      translator: this.#translator,
    });
  }
  #discover(): void {
    this.#discovered = true;
    const executable = discoverExecutable(this.pages.regions, this.pages.reader);
    if (!executable || executable.codeEnd - executable.codeStart > MaxCodeBytes) return;
    this.#executable = executable;
    const { codeStart: start, codeEnd: end } = executable;
    this.layout = { ...this.layout, index: { ...this.layout.index, start, end } };
    for (const code of this.pages.snapshots(start, end)) this.#translator.setCode(code);
    const { cache, profile } = this.#options;
    if (cache && this.#options.ahead !== false && translationAheadEnabled())
      this.#startAot(executable, cache);
    if (!profile) return;
    const limit = this.#code.budget.limit;
    for (const job of this.#jobs.replay(profile, this.#profile, executable, limit, cache)) {
      this.#replay.push(job);
      for (const range of job.functions) this.#planned.add(range.start);
    }
    this.statistics.replayModules = this.#replay.length;
    this.#schedule();
  }
  readonly #handled = (start: number) =>
    this.#code.translated.has(start) || this.#planned.has(start);
  /** Function table slot + 1 for a guest PC, 0 when not translated. */
  readonly entry = (pc: number): number => this.#code.entry(pc);
  /**
   * Like `entry`, for code the main thread is about to run: puts back an armed module and
   * instantiates a module deferred for workers.
   */
  readonly enter = (pc: number): number =>
    this.#modules.materialize(this.#code.touch(this.entry(pc)));
  /** Retranslates the function containing `pc` with `pc` as an extra entry label. */
  discoveredEntry(pc: number): void {
    const range = functionAt(this.#executable, pc);
    if (!range || !this.#profile.addEntry(range.start, pc)) return;
    this.#code.translated.delete(range.start);
    this.#planned.delete(range.start);
    this.#queued.add(range.start);
    this.statistics.retranslations++;
    this.#schedule();
  }
  /** Queues the function (or foreign page) containing a PC the interpreter is about to run. */
  note(pc: number): void {
    if (!this.#discovered) this.#discover();
    const executable = this.#executable;
    if (!executable) return;
    if (
      !(pc & (WORD_BYTES - 1)) &&
      (pc < executable.codeStart || pc >= executable.codeEnd) &&
      !this.excluded(pc) &&
      this.pages.word(pc) !== undefined
    ) {
      if (this.#foreignQueue.note(pageOf(pc), pc)) this.#schedule();
      return;
    }
    const range = functionAt(executable, pc);
    if (!range || this.#handled(range.start) || this.#queued.has(range.start)) return;
    if (this.#aotHot.enter(range.start) && this.#aot?.request(range.start)) return this.#schedule();
    if (!this.#hot.enter(range.start)) return;
    this.#queued.add(range.start);
    this.statistics.pendingFunctions = this.#queued.size;
    this.#schedule();
  }
  #startAot(executable: Executable, app: string): void {
    this.#aot = new AheadOfTime(executable, app, {
      job: (functions, key) =>
        this.#jobs.build(functions, this.#profile.entriesOf(functions), [], key),
      prepare: (job) => this.#translator.prepare(job),
      busy: () => this.#working || this.#replay.length > 0 || this.#queued.size > 0,
      closed: () => this.#closed,
      progress: (aotPrepared, aotChunks) =>
        Object.assign(this.statistics, { aotPrepared, aotChunks }),
    });
    void this.#aot.start();
  }
  #schedule(): void {
    const waiting =
      this.#queued.size + this.#foreignQueue.size + this.#replay.length + (this.#aot?.waiting ?? 0);
    if (this.#working || this.#closed || !waiting) return;
    this.#working = true;
    const urgent =
      this.#replay.length || this.#aot?.waiting || this.#queued.size >= Coalesce.Functions;
    const run = async (): Promise<void> => {
      await this.#batch().catch((error: unknown) => recordError(this.statistics, error));
      this.#working = false;
      this.#schedule();
    };
    setTimeout(() => void run(), urgent ? 0 : Coalesce.DelayMs);
  }
  async #foreignBatch(): Promise<void> {
    for (const [page, entries] of this.#foreignQueue.take()) {
      const start = page * PageBytes,
        pages = this.pages.snapshots(start, start + PageBytes + PageBytes);
      // The page can be written or unmapped meanwhile.
      const compiled = await this.#compile(
        this.#jobs.build([{ start, end: start + PageBytes }], entries, pages),
        () => unchanged(this.pages, pages),
      );
      if (this.#closed) return;
      if (compiled) this.#code.placePage(page, compiled);
    }
  }
  /** Drops every module so the engine can free its code; hot functions translate again. */
  #flush(): void {
    this.#epoch++;
    this.#code.clear();
    this.windows.dropped();
    this.#replay.length = 0;
    this.#planned.clear();
    this.#modules.reset();
    this.#aot?.suspend();
    this.#foreignQueue.clear();
    this.#pageEntries.clear();
    this.statistics.flushes++;
  }
  /** Flushes, or with a reclaimer drops the code that ran longest ago; never with translated frames live. */
  #makeRoom(): void {
    if (this.codeOnStack()) return;
    if (this.#labels.crowded || this.#code.mustFlush) this.#flush();
    else this.#code.reclaim();
  }
  async #batch(): Promise<void> {
    this.#makeRoom();
    if (this.#foreignQueue.size) await this.#foreignBatch();
    const replay = this.#replay.shift();
    if (replay) return this.#install(replay, true);
    const chunk = this.#aot?.take();
    if (chunk) return this.#install(chunk, false, false);
    const executable = this.#executable;
    if (!executable) return;
    const ranges = collectBatch({
      queued: this.#queued,
      executable,
      handled: this.#handled,
      readWord: (address) => this.pages.word(address),
      limits: Batch,
    });
    this.statistics.pendingFunctions = this.#queued.size;
    if (ranges.length)
      await this.#install(this.#jobs.build(ranges, this.#profile.entriesOf(ranges), []), false);
  }
  /** Compiles a job and points the index at its functions; replayed functions retranslated meanwhile are skipped. */
  #compile(job: TranslationJob, current = () => true) {
    const epoch = this.#epoch;
    return this.#modules.compile(job, () => !this.#closed && epoch === this.#epoch && current());
  }
  async #install(job: TranslationJob, replay: boolean, record = true): Promise<void> {
    const compiled = await this.#compile(job);
    if (!compiled) {
      for (const range of job.functions)
        if (!this.#closed && (!replay || this.#planned.delete(range.start)))
          this.#queued.add(range.start);
      return;
    }
    // A function translated on demand meanwhile, perhaps with an entry this job did not know, stays.
    const placed = this.#code.placeBatch(
      compiled,
      (start) => (!replay || this.#planned.delete(start)) && !this.#code.translated.has(start),
    );
    if (record) for (const start of placed) this.#profile.record(start);
    this.statistics.batches++;
    this.statistics.translatedFunctions = this.#code.translated.size;
    this.#profile.scheduleSave(this.#options.onProfile, PROFILE_SAVE_MS);
  }
  /**
   * The job that translates the code at `pc`, for an execution worker to translate and compile;
   * undefined when nothing there can be translated.
   */
  planCode(pc: number): PlannedCode | undefined {
    if (!this.#discovered) this.#discover();
    this.#makeRoom();
    const demand = demandAt(pc, this.#executable, this.#profile, this.#pageEntries, this.windows);
    return demand && this.#jobs.plan(pc, demand, this.#epoch);
  }
  /**
   * Installs a worker's module for `planned`; false when a flush, a write to the executable or to
   * the bytes the job carries made the plan stale, or the code was installed meanwhile (perhaps
   * with entries the plan lacks).
   */
  adopt(planned: PlannedCode, foreign: ForeignModule): boolean {
    if (planned.epoch !== this.#epoch || this.#closed || this.entry(planned.pc)) return false;
    if (!unchanged(this.pages, planned.job.pages)) return false;
    return this.#place(planned, this.#modules.adopt(foreign));
  }
  /**
   * Translates and installs the code at `pc` on the calling thread, for an engine with no
   * interpreter to run it meanwhile. False when nothing was installed for `pc`. `lostIn` is the start
   * of the function that just left at `pc` because it does not translate the instruction, or 0. With
   * `forWorker` the main thread keeps no instance of the module until it enters the code itself.
   */
  translateNow(pc: number, lostIn = 0, forWorker = false): boolean {
    // Timed from the call, after planning, to the end of compiling.
    const now = (planned: PlannedCode, started = performance.now()): boolean =>
      this.#place(planned, this.#modules.now(planned.job, forWorker), performance.now() - started);
    // Before making room, which can drop the window just left:
    const left = this.windows.recover(pc, lostIn),
      lostWindow = this.windows.has(lostIn);
    this.#makeRoom();
    if (left) now(this.#jobs.plan(pc, windowDemand(left, this.windows), this.#epoch));
    if (lostIn && !lostWindow) this.discoveredEntry(pc);
    if (this.windows.runs(pc)) return true;
    const planned = this.planCode(pc);
    if (!planned || !now(planned)) return false;
    // Other instructions known to run can overlap the one at `pc`; planned again, its window leaves them out.
    const again = planned.window && !this.windows.runs(pc) ? this.planCode(pc) : undefined;
    return !again || now(again);
  }
  /** Code for the rest of the IT block at `pc`, which a fault stopped in with state `it`. */
  readonly restOfBlock = (pc: number, it: number) =>
    this.#code.rests.take(pc, it, () => {
      this.#makeRoom();
      return this.#modules.alone(this.#jobs.rest(pc, it));
    });
  #place(planned: PlannedCode, installed: InstalledModule, milliseconds = 0): boolean {
    const { pc, range, window, job } = planned,
      slot = installed.slots[0];
    if (slot === undefined) return false;
    if (!range) return this.#code.placePage(pageOf(pc), installed);
    const [translated] = installed.translation.functions;
    const area = window ? this.windows.record(range, job.entries, slot + 1, translated) : range;
    this.#code.placeFunction(area, slot, milliseconds);
    this.#code.track(installed, [{ slot, range: area }]);
    this.#profile.record(range.start);
    this.statistics.translatedFunctions = this.#code.translated.size;
    this.#profile.scheduleSave(this.#options.onProfile, PROFILE_SAVE_MS);
    return true;
  }
  /** Drops translations covering written guest memory; later entries retranslate from new bytes. */
  invalidate(address: number, length: number): void {
    const { pages, windows, statistics } = this,
      { foreign, index, translated, rests } = this.#code,
      queue = { foreignQueue: this.#foreignQueue, translator: this.#translator },
      code = { foreign, index, translated, rests, windows, executable: this.#executable };
    if (invalidateCode({ ...queue, ...code, pages, statistics }, address, length)) this.#epoch++;
    this.sweep();
  }
  /** Drops code that newer code replaced, as soon as no translated frame is on the stack. */
  readonly sweep = (): void => this.#code.sweep();
  close(): void {
    this.#closed = true;
    this.#profile.flush(this.#options.onProfile);
    this.#translator.close();
    this.pages.close();
    this.#code.budget.release();
  }
}
