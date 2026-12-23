/** What makes a masked QR code hard to read, by the rules of ISO 18004, 7.8.3. */
const Penalty = { Run: 3, Block: 3, Finder: 40, Balance: 10 } as const;
const RUN = 5;
const FINDERS = ["10111010000", "00001011101"];
const HALF_PERCENT = 50;
const BALANCE_STEP = 5;
const PERCENT = 100;

function linePenalty(line: string): number {
  let total = 0;
  for (const [run] of line.matchAll(/0{5,}|1{5,}/gu)) total += Penalty.Run + run.length - RUN;
  for (const finder of FINDERS)
    for (let at = line.indexOf(finder); at >= 0; at = line.indexOf(finder, at + 1))
      total += Penalty.Finder;
  return total;
}
export function penaltyOf(rows: readonly (readonly boolean[])[]): number {
  const text = (line: readonly (boolean | undefined)[]) =>
    line.map((dark) => (dark ? "1" : "0")).join("");
  let total = 0,
    dark = 0;
  rows.forEach((row, y) => {
    total += linePenalty(text(row)) + linePenalty(text(rows.map((other) => other[y])));
    row.forEach((value, x) => {
      dark += Number(value);
      const next = rows[y + 1];
      if (
        x + 1 < row.length &&
        next &&
        value === row[x + 1] &&
        value === next[x] &&
        value === next[x + 1]
      )
        total += Penalty.Block;
    });
  });
  const share = (dark * PERCENT) / (rows.length * rows.length);
  return total + Math.floor(Math.abs(share - HALF_PERCENT) / BALANCE_STEP) * Penalty.Balance;
}
