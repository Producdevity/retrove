/** Work that arrives on a thread's run loop, in the modes it was scheduled for. */
export interface LoopSource {
  /** Delivers what is ready and tells whether there was any. */
  pump(loop: number, mode: string): Promise<boolean>;
  /** Whether a run of the loop in this mode has something to wait for. */
  waiting(loop: number, mode: string): boolean;
  ready(loop: number, mode: string): boolean;
  pending(): number;
}

export class LoopSources implements LoopSource {
  private readonly sources: LoopSource[] = [];

  add(source: LoopSource): void {
    this.sources.push(source);
  }
  async pump(loop: number, mode: string): Promise<boolean> {
    let handled = false;
    for (const source of this.sources) if (await source.pump(loop, mode)) handled = true;
    return handled;
  }
  waiting(loop: number, mode: string): boolean {
    return this.sources.some((source) => source.waiting(loop, mode));
  }
  ready(loop: number, mode: string): boolean {
    return this.sources.some((source) => source.ready(loop, mode));
  }
  pending(): number {
    return this.sources.reduce((total, source) => total + source.pending(), 0);
  }
}
