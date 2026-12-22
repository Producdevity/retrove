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

/** The size a sample description gives for its frames. */
export type FrameSize = readonly [width: number, height: number];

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
  readonly frame?: FrameSize;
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
  const [frameWidth, frameHeight] = spec.frame ?? [spec.width, spec.height];
  const stsd = body(94, (view) => {
    view.setUint32(4, 1);
    view.setUint32(8, 86);
    view.setUint16(40, frameWidth);
    view.setUint16(42, frameHeight);
  });
  return box(
    "trak",
    box("tkhd", tkhd),
    box(
      "mdia",
      box("mdhd", mdhd),
      box("hdlr", hdlr),
      box("minf", box("stbl", box("stsd", stsd), box("stts", stts), box("stsz", stsz))),
    ),
  );
}

const IDENTITY = [1, 0, 0, 1] as const;
const QUARTER_TURN = [0, 1, -1, 0] as const;
const SHOWN: FrameSize = [640, 360];
const VIDEO_SAMPLE_BYTES = 1000;

/**
 * A QuickTime file with a 640x360 30 fps video track and an audio track, both ten seconds long;
 * `turned` rotates the video a quarter turn. `shown` is the size in the track header, and `frame`
 * the one in the sample description.
 */
export function movieFile(turned = false, shown = SHOWN, frame = shown): Uint8Array<ArrayBuffer> {
  const video = track({
    id: 1,
    handler: "vide",
    width: shown[0],
    height: shown[1],
    frame,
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
