const encoder = new TextEncoder();
const FIXED_ONE = 0x10000;

function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const size = 8 + parts.reduce((total, part) => total + part.length, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, size);
  bytes.set(encoder.encode(type), 4);
  let at = 8;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

function body(length: number, fill: (view: DataView) => void): Uint8Array {
  const bytes = new Uint8Array(length);
  fill(new DataView(bytes.buffer));
  return bytes;
}

export interface TrackSpec {
  readonly id: number;
  readonly handler: string;
  readonly width: number;
  readonly height: number;
  readonly timescale: number;
  readonly units: number;
  readonly samples: number;
  readonly sampleBytes: number;
  /** The a, b, c and d of the display matrix, in whole units. */
  readonly matrix: readonly [number, number, number, number];
}
const LANGUAGE_ENGLISH = 0x15c7;

function track(spec: TrackSpec): Uint8Array {
  const tkhd = body(84, (view) => {
    view.setUint32(0, 3);
    view.setUint32(12, spec.id);
    const [a, b, c, d] = spec.matrix;
    for (const [at, value] of [
      [40, a],
      [44, b],
      [52, c],
      [56, d],
    ] as const)
      view.setInt32(at, value * FIXED_ONE);
    view.setUint32(76, spec.width * FIXED_ONE);
    view.setUint32(80, spec.height * FIXED_ONE);
  });
  const mdhd = body(24, (view) => {
    view.setUint32(12, spec.timescale);
    view.setUint32(16, spec.units);
    view.setUint16(20, LANGUAGE_ENGLISH);
  });
  const stsz = body(12, (view) => {
    view.setUint32(4, spec.sampleBytes);
    view.setUint32(8, spec.samples);
  });
  const hdlr = body(24, (view) =>
    view.setUint32(8, new DataView(encoder.encode(spec.handler).buffer).getUint32(0)),
  );
  const stts = body(16, (view) => {
    view.setUint32(4, 1);
    view.setUint32(8, spec.samples);
    view.setUint32(12, 1);
  });
  return box(
    "trak",
    box("tkhd", tkhd),
    box(
      "mdia",
      box("mdhd", mdhd),
      box("hdlr", hdlr),
      box("minf", box("stbl", box("stts", stts), box("stsz", stsz))),
    ),
  );
}

const IDENTITY = [1, 0, 0, 1] as const;
const QUARTER_TURN = [0, 1, -1, 0] as const;
const VIDEO_SAMPLE_BYTES = 1000;

/**
 * A QuickTime file with a 640x360 30 fps video track and an audio track, both ten seconds long;
 * `turned` rotates the video a quarter turn.
 */
export function movieFile(turned = false): Uint8Array<ArrayBuffer> {
  const video = track({
    id: 1,
    handler: "vide",
    width: 640,
    height: 360,
    timescale: 600,
    units: 6000,
    samples: 300,
    sampleBytes: VIDEO_SAMPLE_BYTES,
    matrix: turned ? QUARTER_TURN : IDENTITY,
  });
  const audio = track({
    id: 2,
    handler: "soun",
    width: 0,
    height: 0,
    timescale: 44100,
    units: 441000,
    samples: 1,
    sampleBytes: 0,
    matrix: IDENTITY,
  });
  const ftyp = box("ftyp", encoder.encode("qt  "));
  return Uint8Array.from([
    ...ftyp,
    ...box("moov", video, audio),
    ...box("mdat", new Uint8Array(8)),
  ]);
}
