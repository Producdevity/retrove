import type { StructureRegistrar } from "../objc/registrars";
import type { MediaParts } from "../media/media-functions";
import type { ResumeRequests } from "../media/resume-requests";
import { pointerResult } from "../objc/runtime-types";
import type { ServiceHost } from "../services/host";
import type { AssetLocation, SourceHost } from "./asset-source";

/** Files outside the bundle, by the NSURL that names them. */
export interface MediaFiles {
  exists(url: number): Promise<boolean>;
  /** Rejects where the file cannot be written. */
  write(url: number, media: Blob): Promise<void>;
  remove(url: number): Promise<void>;
}

/** What the AVFoundation classes need from the runtime and the page. */
export interface AvPlatform extends ServiceHost, SourceHost {
  readonly structure: StructureRegistrar;
  readonly resume: ResumeRequests;
  /** The NSString constant for `text`, which lives as long as the guest. */
  constant(text: string): number;
  /** Where the media a file or network URL names comes from. */
  locate(url: number): Promise<AssetLocation>;
  /** The files that the app writes media to. */
  readonly files: MediaFiles;
  /** Runs a block on a dispatch queue, or on the main queue for zero; `done` follows it. */
  enqueue(
    queue: number,
    block: number,
    args: readonly number[],
    done?: () => Promise<void>,
  ): Promise<void>;
  /** Keeps a dispatch queue while something is delivered to it. */
  retainQueue(queue: number): void;
  releaseQueue(queue: number): Promise<void>;
  /** Runs a block as iOS runs completion blocks: on a queue that is not the main one. */
  background(block: number, args: readonly number[], done?: () => Promise<void>): Promise<void>;
  /** A CGImage that the caller owns, from RGBA pixels. */
  createImage(width: number, height: number, rgba: ArrayLike<number>): number;
  /** A CGColor as CSS; undefined for other objects. */
  color(pointer: number): string | undefined;
  /** Sends a message whose result is a structure of `words` words. */
  sendStructure(
    self: number,
    selector: string,
    args: number[],
    words: number,
  ): Promise<readonly number[]>;
  /** The CoreMedia and CoreVideo objects that the app's functions work with. */
  media(): MediaParts;
  note(message: string, details?: unknown): void;
}

export interface AvHost extends AvPlatform {
  /** Sends will/didChangeValueForKey: around `change`, so observers see the old and new values. */
  changeValue(object: number, key: string, change: () => void): Promise<void>;
  /** Posts `notification` with one entry in its userInfo dictionary. */
  postWithObject(notification: string, object: number, key: string, value: number): Promise<void>;
}

export function avHost(platform: AvPlatform): AvHost {
  return {
    ...platform,
    async changeValue(object, key, change) {
      const name = platform.string(key);
      await platform.send(object, "willChangeValueForKey:", [name], true);
      change();
      await platform.send(object, "didChangeValueForKey:", [name], true);
    },
    async postWithObject(notification, object, key, value) {
      const info = pointerResult(
        await platform.send(platform.classNamed("NSDictionary"), "dictionaryWithObject:forKey:", [
          value,
          platform.string(key),
        ]),
      );
      const center = pointerResult(
        await platform.send(platform.classNamed("NSNotificationCenter"), "defaultCenter"),
      );
      await platform.send(center, "postNotificationName:object:userInfo:", [
        platform.string(notification),
        object,
        info,
      ]);
    },
  };
}
