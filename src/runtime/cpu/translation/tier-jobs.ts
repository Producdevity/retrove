import { HalfBytes } from "./bits";
import type { Executable } from "./executable";
import { relativeLayout, type StateLayout } from "./layout";
import { simdSupported } from "./simd-support";
import { replayLimits, STOP_PC, type PlannedCode } from "./tier-options";
import type { Demand } from "./code-range";
import { buildJob, type CodeSnapshot, type TranslationJob } from "./translation-job";
import type { FunctionRange } from "./translation-types";
import { moduleSlot } from "./translation-store";
import {
  profileBatches,
  type ProfileRecorder,
  type TranslationProfile,
} from "./translation-profile";

/** Builds translation jobs with arena-relative addresses, so their modules are valid at any base. */
export class TierJobs {
  constructor(
    private readonly layout: () => StateLayout,
    private readonly executable: () => Executable | undefined,
    private readonly shared: boolean,
    private readonly faults = false,
  ) {}
  build(
    functions: readonly FunctionRange[],
    entries: readonly number[],
    pages: readonly CodeSnapshot[],
    cacheKey?: string,
  ): TranslationJob {
    const executable = this.executable(),
      code = executable && { start: executable.codeStart, end: executable.codeEnd };
    return buildJob({
      functions,
      entries,
      pages,
      layout: relativeLayout(this.layout()),
      stopPC: STOP_PC,
      code: pages.length ? undefined : code,
      cacheKey,
      shared: this.shared,
      simd: simdSupported(),
      faults: this.faults,
    });
  }
  /** The job for `demand`, made to run the code at `pc` now. */
  plan(pc: number, demand: Demand, epoch: number): PlannedCode {
    const { range, window, entries, pages } = demand;
    return { pc, range, window, job: this.build([demand.function], entries, pages), epoch };
  }
  /** The job for what is left at `pc` of an IT block; installed code enters blocks only at their IT instruction. */
  rest(pc: number, it: number): TranslationJob {
    return { ...this.build([{ start: pc, end: (pc & ~1) + HalfBytes }], [], []), it };
  }
  /** One job per batch of the functions an earlier launch translated. */
  replay(
    profile: TranslationProfile,
    recorder: ProfileRecorder,
    executable: Executable,
    /** The code budget, which bounds how much is replayed. */
    budget: number,
    cache: string | undefined,
  ): TranslationJob[] {
    return profileBatches(profile, executable, replayLimits(budget)).map((functions, index) =>
      this.build(functions, recorder.entriesOf(functions), [], cache && moduleSlot(cache, index)),
    );
  }
}
