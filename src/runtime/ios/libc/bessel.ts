const TWO = 2;
const THREE = 3;
const FOUR = 4;
const EIGHT = 8;
const MAX_TERMS = 60;
const QUARTER = 0.25;
const EULER = 0.5772156649015329;
const TWO_OVER_PI = TWO / Math.PI;
/** Beyond this argument the Hankel expansion is accurate unless the order is also large. */
const ASYMPTOTIC_FROM = 25;
const ASYMPTOTIC_ALWAYS = 1e4;
const TINY = 1e-8;
const RESCALE_LIMIT = 1e250;
const RESCALE_FACTOR = 1e-250;
const SEED = 1e-300;
const EPSILON = 1e-17;
const START_MARGIN = 16;
const START_SPREAD = 40;

/** J_m(x) for m = 0..count, by Miller's backward recurrence normalized with J0 + 2 sum J2k = 1. */
function regularSeries(count: number, x: number): Float64Array {
  const peak = Math.max(count, Math.ceil(x));
  const start =
    TWO * Math.ceil((peak + START_MARGIN + Math.ceil(Math.sqrt(START_SPREAD * peak))) / TWO);
  const values = new Float64Array(start + TWO);
  values[start] = SEED;
  for (let m = start; m > 0; m--) {
    values[m - 1] = ((TWO * m) / x) * (values[m] ?? 0) - (values[m + 1] ?? 0);
    if (Math.abs(values[m - 1] ?? 0) > RESCALE_LIMIT)
      for (let k = m - 1; k <= start; k++) values[k] = (values[k] ?? 0) * RESCALE_FACTOR;
  }
  let norm = values[0] ?? 0;
  for (let k = TWO; k <= start; k += TWO) norm += TWO * (values[k] ?? 0);
  return values.map((value) => value / norm);
}

/** Hankel's large-argument expansion; returns [J_n, Y_n]. */
function asymptotic(n: number, x: number): readonly [number, number] {
  const mu = FOUR * n * n,
    step = EIGHT * x;
  let term = 1,
    p = 1,
    q = 0,
    previous = Infinity;
  for (let k = 1; k < MAX_TERMS; k++) {
    term *= (mu - (TWO * k - 1) ** TWO) / (k * step);
    if (Math.abs(term) > previous || Math.abs(term) < EPSILON) break;
    previous = Math.abs(term);
    const phase = k % FOUR;
    if (phase === 1) q += term;
    else if (phase === TWO) p -= term;
    else if (phase === THREE) q -= term;
    else p += term;
  }
  const chi = x - (n / TWO + QUARTER) * Math.PI,
    scale = Math.sqrt(TWO_OVER_PI / x);
  return [
    scale * (p * Math.cos(chi) - q * Math.sin(chi)),
    scale * (p * Math.sin(chi) + q * Math.cos(chi)),
  ];
}

function useAsymptotic(n: number, x: number): boolean {
  return x > ASYMPTOTIC_ALWAYS || (x >= ASYMPTOTIC_FROM && x > (n * n) / TWO);
}

/** Y0 and Y1 from the Neumann series over J_m. */
function neumann(series: Float64Array, x: number): readonly [number, number] {
  const log = Math.log(x / TWO) + EULER;
  const j = (m: number): number => series[m] ?? 0;
  let sum = 0,
    slope = 0;
  const last = series.length - TWO;
  for (let k = 1; TWO * k + 1 <= last; k++) {
    const sign = k % TWO ? 1 : -1;
    sum += (sign * j(TWO * k)) / k;
    slope += (sign * (j(TWO * k - 1) - j(TWO * k + 1))) / (TWO * k);
  }
  const y0 = TWO_OVER_PI * (log * j(0) + TWO * sum);
  const derivative = TWO_OVER_PI * (j(0) / x - log * j(1) + TWO * slope);
  return [y0, -derivative];
}

const reflect = (n: number, value: number): number => (n < 0 && n % TWO ? -value : value);

export function besselJ(order: number, x: number): number {
  const n = Math.abs(order);
  if (Number.isNaN(x)) return NaN;
  if (x < 0) return reflect(order, n % TWO ? -besselJ(n, -x) : besselJ(n, -x));
  if (x === Infinity) return 0;
  if (x === 0) return reflect(order, n === 0 ? 1 : 0);
  if (x < TINY) {
    let value = 1;
    for (let k = 1; k <= n; k++) value *= x / (TWO * k);
    return reflect(order, value);
  }
  if (useAsymptotic(n, x)) return reflect(order, asymptotic(n, x)[0]);
  return reflect(order, regularSeries(n, x)[n] ?? 0);
}

export function besselY(order: number, x: number): number {
  const n = Math.abs(order);
  if (Number.isNaN(x) || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return 0;
  if (useAsymptotic(n, x)) return reflect(order, asymptotic(n, x)[1]);
  let low: number, high: number;
  if (x < TINY) {
    low = TWO_OVER_PI * (Math.log(x / TWO) + EULER);
    high = -TWO_OVER_PI / x;
  } else [low, high] = neumann(regularSeries(Math.max(n, 1), x), x);
  if (n === 0) return low;
  for (let k = 1; k < n; k++) [low, high] = [high, ((TWO * k) / x) * high - low];
  return reflect(order, high);
}
