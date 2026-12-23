import { Patience } from "../patience";

/** So many pictures may wait in an encoder at once. One that puts nothing out before more is of no use. */
export const MOST_WAITING = 6;
const TRIAL_MS = 1500;
const MICROSECONDS = 1_000_000;
const PIXEL_BYTES = 4;
/** The end of a codec string, which names the level. */
const LEVEL_DIGITS = 2;
/** A size that every encoder takes, for the pictures of a trial. */
const Trial = { Width: 320, Height: 240, BitRate: 500_000, FrameRate: 30, Frames: 8192 } as const;

/** Starts an encoder that says whether it works, and gives back what closes it. */
type Attempt = (answer: (works: boolean) => void) => () => void;
/** What is known of the encoders of a browser, which are its constructors. */
const known = new WeakMap<object, Map<string, Promise<boolean>>>();

async function attempted(start: Attempt): Promise<boolean> {
  const ends: (() => void)[] = [];
  const answer = new Promise<boolean>((resolve) => {
    const wait = new Patience(TRIAL_MS, () => resolve(false));
    ends.push(() => wait.stop());
    wait.start();
    ends.push(start(resolve));
  });
  const works = await answer.catch(() => false);
  for (const end of ends) end();
  return works;
}
/**
 * Whether an encoder puts anything out. Browsers name codecs as supported whose encoders take
 * everything and never answer, so each is tried once.
 */
function works(encoder: object, codec: string, start: Attempt): Promise<boolean> {
  let codecs = known.get(encoder);
  if (!codecs) known.set(encoder, (codecs = new Map<string, Promise<boolean>>()));
  let answer = codecs.get(codec);
  if (!answer) codecs.set(codec, (answer = attempted(start)));
  return answer;
}
const closing = (encoder: { readonly state: CodecState; close(): void }) => (): void => {
  if (encoder.state !== "closed") encoder.close();
};

/**
 * Whether the browser really encodes pictures with the profile of an H.264 codec, at any level. The
 * trial never flushes: Safari has encoders that answer a flush after one picture and nothing else.
 */
export const encodesPictures = (codec: string): Promise<boolean> =>
  works(VideoEncoder, codec.slice(0, -LEVEL_DIGITS), (answer) => {
    const { Width: width, Height: height } = Trial,
      encoder = new VideoEncoder({ output: () => answer(true), error: () => answer(false) });
    encoder.configure({
      codec,
      width,
      height,
      bitrate: Trial.BitRate,
      framerate: Trial.FrameRate,
      avc: { format: "avc" },
    });
    const pixels = new Uint8Array(width * height * PIXEL_BYTES);
    for (let number = 0; number < MOST_WAITING; number++) {
      const picture = new VideoFrame(pixels, {
        format: "BGRX",
        codedWidth: width,
        codedHeight: height,
        timestamp: Math.round((number * MICROSECONDS) / Trial.FrameRate),
      });
      encoder.encode(picture, { keyFrame: number === 0 });
      picture.close();
    }
    return closing(encoder);
  });

/** Whether the browser really encodes sound, and comes to an end with it. */
export const encodesSound = (config: AudioEncoderConfig): Promise<boolean> => {
  const { codec, sampleRate, numberOfChannels } = config;
  return works(AudioEncoder, `${codec}/${sampleRate}/${numberOfChannels}`, (answer) => {
    let packets = 0;
    const encoder = new AudioEncoder({ output: () => packets++, error: () => answer(false) });
    encoder.configure(config);
    const silence = new AudioData({
      format: "f32",
      sampleRate,
      numberOfChannels,
      numberOfFrames: Trial.Frames,
      timestamp: 0,
      data: new Float32Array(Trial.Frames * numberOfChannels),
    });
    encoder.encode(silence);
    silence.close();
    encoder.flush().then(
      () => answer(packets > 0),
      () => answer(false),
    );
    return closing(encoder);
  });
};
