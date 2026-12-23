import { AvError } from "./constants";
import { MediaFailure } from "./element";

/** How long media on the device may keep the app waiting; Safari can hold back what it loads. */
export const MEDIA_EVENT_MS = 3000;

/** Media that did not answer in time. */
export class MediaLate extends MediaFailure {
  constructor(name: string) {
    super(AvError.DecodeFailed, `The browser did not report "${name}" in time`);
  }
}

/** Waits for an event of an element; `failed` lets the owner end the wait with a failure. */
export function mediaEvent(
  surface: EventTarget,
  name: string,
  limit: number | undefined,
  failed: (end: (reason: MediaFailure) => void) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = (reason?: MediaFailure): void => {
      clearTimeout(timer);
      surface.removeEventListener(name, heard);
      if (reason) reject(reason);
      else resolve();
    };
    const heard = () => settle(),
      timer =
        limit === undefined ? undefined : setTimeout(() => settle(new MediaLate(name)), limit);
    surface.addEventListener(name, heard, { once: true });
    failed(settle);
  });
}
