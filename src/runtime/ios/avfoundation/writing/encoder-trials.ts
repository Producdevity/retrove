import { deferred } from "../../../../storage/files/deferred";
import { Patience } from "../patience";

const TRIAL_MS = 1500;
const PIXEL_BYTES = 4;
/** The end of a codec string, which names the level. */
const LEVEL_DIGITS = 2;
/** A size that every encoder takes, for the one picture of a trial. */
const Trial = { Width: 320, Height: 240, BitRate: 500_000, FrameRate: 30, Frames: 8192 } as const;

/** Starts an encoder that says whether it works, and gives back what closes it. */
type Attempt = (answer: (works: boolean) => void) => () => void;
/** What is known of the encoders of a browser, which are its constructors. */
const known = new WeakMap<object, Map<string, Promise<boolean>>>();

async function attempted(start: Attempt): Promise<boolean> {
  const { promise, resolve } = deferred<boolean>(),
    wait = new Patience(TRIAL_MS, () => resolve(false));
  let close: (() => void) | undefined;
  try {
    close = start(resolve);
    wait.start();
    return await promise;
  } catch {
    return false;
  } finally {
    wait.stop();
    close?.();
  }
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

/** Whether the browser really encodes pictures with the profile of an H.264 codec, at any level. */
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
    const picture = new VideoFrame(new Uint8Array(width * height * PIXEL_BYTES), {
      format: "BGRX",
      codedWidth: width,
      codedHeight: height,
      timestamp: 0,
    });
    encoder.encode(picture, { keyFrame: true });
    picture.close();
    encoder.flush().catch(() => answer(false));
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
