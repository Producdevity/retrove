const SMOOTHING = 0.1;
const MILLISECONDS_PER_SECOND = 1000;

/** How much of each slice's playing time rendering it took, as AUGraphGetCPULoad reports. */
export class RenderLoad {
  #average = 0;
  #maximum = 0;
  get average(): number {
    return this.#average;
  }
  record(milliseconds: number, seconds: number): void {
    const load = milliseconds / MILLISECONDS_PER_SECOND / seconds;
    this.#average += (load - this.#average) * SMOOTHING;
    this.#maximum = Math.max(this.#maximum, load);
  }
  /** The highest load since the last call. */
  takeMaximum(): number {
    const maximum = this.#maximum;
    this.#maximum = 0;
    return maximum;
  }
  reset(): void {
    this.#average = 0;
    this.#maximum = 0;
  }
}
