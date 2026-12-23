import { LAST_VERSION, sizeOf, type CorrectionLevel } from "./codewords";

const FINDER_REACH = 4;
const FINDER_CENTER = 3;
const FINDER_RING = 2;
const TIMING = 6;
const ALIGNMENT_REACH = 2;
/** Alignment patterns start with version 2, version information with version 7. */
const Version = { Alignment: 2, Information: 7 } as const;
const Alignment = { Spacing: 7, Wide: 32, WideStep: 26, Edge: 13 } as const;
const PAIR = 2;
const BYTE_BITS = 8;
const FORMAT_MASK = 0x5412;
/** The check bits of the format and of the version information. */
const FormatCode = { Bits: 10, Polynomial: 0x537, Length: 15 } as const;
const VersionCode = { Bits: 12, Polynomial: 0x1f25, Length: 18, Rows: 3 } as const;
const LEVEL_BITS: Readonly<Record<CorrectionLevel, number>> = { L: 1, M: 0, Q: 3, H: 2 };
const LEVEL_SHIFT = 3;

function checked(
  value: number,
  code: { readonly Bits: number; readonly Polynomial: number },
): number {
  let rest = value;
  for (let bit = 0; bit < code.Bits; bit++)
    rest = (rest << 1) ^ ((rest >>> (code.Bits - 1)) * code.Polynomial);
  return (value << code.Bits) | rest;
}
/** Whether a mask flips the module at a place. */
export const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % PAIR === 0,
  (_, y) => y % PAIR === 0,
  (x) => x % FINDER_CENTER === 0,
  (x, y) => (x + y) % FINDER_CENTER === 0,
  (x, y) => (Math.floor(x / FINDER_CENTER) + Math.floor(y / PAIR)) % PAIR === 0,
  (x, y) => ((x * y) % PAIR) + ((x * y) % FINDER_CENTER) === 0,
  (x, y) => (((x * y) % PAIR) + ((x * y) % FINDER_CENTER)) % PAIR === 0,
  (x, y) => (((x + y) % PAIR) + ((x * y) % FINDER_CENTER)) % PAIR === 0,
];

/** The rows of a QR code, the top one first; true is dark. */
export class Modules {
  readonly rows: boolean[][];
  readonly #fixed: boolean[][];
  readonly #size: number;
  constructor(private readonly version: number) {
    this.#size = sizeOf(version);
    const grid = () =>
      Array.from({ length: this.#size }, () => Array.from({ length: this.#size }, () => false));
    this.rows = grid();
    this.#fixed = grid();
    this.#drawPatterns();
  }
  #fix(x: number, y: number, dark: boolean): void {
    const row = this.rows[y],
      fixed = this.#fixed[y];
    if (!row || !fixed || x < 0 || x >= this.#size) return;
    row[x] = dark;
    fixed[x] = true;
  }
  #drawPatterns(): void {
    const size = this.#size,
      last = size - 1 - FINDER_CENTER;
    for (let at = 0; at < size; at++) {
      this.#fix(TIMING, at, at % PAIR === 0);
      this.#fix(at, TIMING, at % PAIR === 0);
    }
    for (const [x, y] of [
      [FINDER_CENTER, FINDER_CENTER],
      [last, FINDER_CENTER],
      [FINDER_CENTER, last],
    ] as const)
      this.#drawSquare(x, y, FINDER_REACH, (ring) => ring !== FINDER_RING && ring !== FINDER_REACH);
    const places = this.#alignmentPlaces(),
      end = places.length - 1;
    places.forEach((x, column) =>
      places.forEach((y, row) => {
        const corner =
          (column === 0 && row === 0) ||
          (column === 0 && row === end) ||
          (column === end && row === 0);
        if (!corner) this.#drawSquare(x, y, ALIGNMENT_REACH, (ring) => ring !== 1);
      }),
    );
    this.drawFormat("L", 0);
    this.#drawVersion();
  }
  #drawSquare(x: number, y: number, reach: number, dark: (ring: number) => boolean): void {
    for (let up = -reach; up <= reach; up++)
      for (let across = -reach; across <= reach; across++)
        this.#fix(x + across, y + up, dark(Math.max(Math.abs(across), Math.abs(up))));
  }
  #alignmentPlaces(): number[] {
    if (this.version < Version.Alignment) return [];
    const count = Math.floor(this.version / Alignment.Spacing) + PAIR,
      step =
        this.version === Alignment.Wide
          ? Alignment.WideStep
          : Math.ceil((this.#size - Alignment.Edge) / (count * PAIR - PAIR)) * PAIR;
    const last = this.#size - Alignment.Spacing;
    return [
      TIMING,
      ...Array.from({ length: count - 1 }, (_, index) => last - (count - PAIR - index) * step),
    ];
  }
  drawFormat(level: CorrectionLevel, mask: number): void {
    const bits = checked((LEVEL_BITS[level] << LEVEL_SHIFT) | mask, FormatCode) ^ FORMAT_MASK,
      size = this.#size;
    for (let index = 0; index < FormatCode.Length; index++) {
      const dark = ((bits >>> index) & 1) === 1;
      // The first copy goes around the finder in the corner and skips the timing patterns.
      if (index < TIMING) this.#fix(BYTE_BITS, index, dark);
      else if (index < BYTE_BITS) this.#fix(BYTE_BITS, index + 1, dark);
      else if (index === BYTE_BITS) this.#fix(BYTE_BITS - 1, BYTE_BITS, dark);
      else this.#fix(FormatCode.Length - 1 - index, BYTE_BITS, dark);
      if (index < BYTE_BITS) this.#fix(size - 1 - index, BYTE_BITS, dark);
      else this.#fix(BYTE_BITS, size - FormatCode.Length + index, dark);
    }
    this.#fix(BYTE_BITS, size - BYTE_BITS, true);
  }
  #drawVersion(): void {
    if (this.version < Version.Information || this.version > LAST_VERSION) return;
    const bits = checked(this.version, VersionCode);
    for (let index = 0; index < VersionCode.Length; index++) {
      const dark = ((bits >>> index) & 1) === 1,
        near = this.#size - BYTE_BITS - VersionCode.Rows + (index % VersionCode.Rows),
        far = Math.floor(index / VersionCode.Rows);
      this.#fix(near, far, dark);
      this.#fix(far, near, dark);
    }
  }
  /** Fills the free modules in the zigzag that runs up and down from the lower right corner. */
  drawData(bytes: readonly number[]): void {
    let index = 0;
    for (let right = this.#size - 1; right >= 1; right -= PAIR) {
      if (right === TIMING) right = TIMING - 1;
      const upward = ((right + 1) & PAIR) === 0;
      for (let step = 0; step < this.#size; step++) {
        const y = upward ? this.#size - 1 - step : step;
        for (const x of [right, right - 1]) {
          const row = this.rows[y];
          if (!row || this.#fixed[y]?.[x]) continue;
          const byte = bytes[index >>> LEVEL_SHIFT] ?? 0;
          row[x] = ((byte >>> (BYTE_BITS - 1 - (index % BYTE_BITS))) & 1) === 1;
          index++;
        }
      }
    }
  }
  /** Flips the data modules a mask covers; doing it again takes the mask off. */
  toggleMask(mask: number): void {
    const flips = MASKS[mask];
    this.rows.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (!this.#fixed[y]?.[x] && flips?.(x, y)) row[x] = !dark;
      }),
    );
  }
}
