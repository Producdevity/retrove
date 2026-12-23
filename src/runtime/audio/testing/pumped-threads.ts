import type { AudioThreads, AudioWork } from "../audio-threads";

export interface PumpedThreads extends AudioThreads {
  /** Does what every thread has to do now, unless it is still at it. */
  pump(): Promise<void>;
  /** The threads that have not ended. */
  readonly size: number;
}
/** The audio system's threads for tests without guest threads: they run when a test pumps them. */
export function pumpedThreads(current = (): number => 1): PumpedThreads {
  const works = new Set<AudioWork>(),
    busy = new Set<AudioWork>();
  return {
    get size() {
      return works.size;
    },
    current,
    start(work) {
      works.add(work);
      return { end: () => works.delete(work) };
    },
    async pump() {
      for (const work of [...works]) {
        if (busy.has(work) || !work.ready()) continue;
        busy.add(work);
        try {
          await work.run();
        } finally {
          busy.delete(work);
        }
      }
    },
  };
}
