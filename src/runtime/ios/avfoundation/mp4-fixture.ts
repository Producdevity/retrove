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
  readonly frame?: FrameSize | undefined;
  /** The width and height of a pixel; no entry in the file without it. */
  readonly aspect?: FrameSize | undefined;
  readonly disabled?: boolean;
}
const LANGUAGE_ENGLISH = 0x15c7;

type Turn = TrackSpec["matrix"];
function writeMatrix(view: DataView, at: number, [a, b, c, d]: Turn): void {
  for (const [offset, value] of [
    [0, a],
    [4, b],
    [12, c],
    [16, d],
  ] as const)
    view.setInt32(at + offset, value * FIXED_ONE);
}

function track(spec: TrackSpec): Uint8Array {
  const tkhd = body(84, (view) => {
    view.setUint32(0, spec.disabled ? 2 : 3);
    view.setUint32(12, spec.id);
    writeMatrix(view, 40, spec.matrix);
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
  const { aspect } = spec;
  const stsd = body(aspect ? 110 : 94, (view) => {
    view.setUint32(4, 1);
    view.setUint32(8, aspect ? 102 : 86);
    view.setUint16(40, frameWidth);
    view.setUint16(42, frameHeight);
    if (!aspect) return;
    view.setUint32(94, 16);
    view.setUint32(98, new DataView(encoder.encode("pasp").buffer).getUint32(0));
    view.setUint32(102, aspect[0]);
    view.setUint32(106, aspect[1]);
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

export interface MovieExtras {
  readonly aspect?: FrameSize;
  /** The matrix of the whole movie. */
  readonly matrix?: Turn;
  /** The size of another video track before the first, which is turned off. */
  readonly disabled?: FrameSize;
  /** Turns the video track off as well. */
  readonly allDisabled?: boolean;
}

/**
 * A QuickTime file with a 640x360 30 fps video track and an audio track, both ten seconds long;
 * `turned` rotates the video a quarter turn. `shown` is the size in the track header, and `frame`
 * the one in the sample description. `extras` has what few files have.
 */
export function movieFile(
  turned = false,
  shown = SHOWN,
  frame = shown,
  extras: MovieExtras = {},
): Uint8Array<ArrayBuffer> {
  const { aspect, matrix, disabled } = extras;
  const spec: TrackSpec = {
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
    aspect,
    disabled: extras.allDisabled ?? false,
  };
  const videos = [track(spec)];
  if (disabled)
    videos.unshift(
      track({
        ...spec,
        id: 3,
        width: disabled[0],
        height: disabled[1],
        frame: disabled,
        disabled: true,
      }),
    );
  const mvhd = body(100, (view) => writeMatrix(view, 36, matrix ?? IDENTITY));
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
    ...box("moov", ...(matrix ? [box("mvhd", mvhd)] : []), ...videos, audio),
    ...box("mdat", new Uint8Array(8)),
  ]);
}
