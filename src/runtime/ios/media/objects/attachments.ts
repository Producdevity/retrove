import { newDictionary } from "./media-host";
import type { MediaHost } from "./media-host";

/** CMAttachmentMode and CVAttachmentMode. */
export const AttachmentMode = { ShouldNotPropagate: 0, ShouldPropagate: 1 } as const;
interface Attachment {
  readonly key: number;
  readonly value: number;
  readonly mode: number;
}

/** The keyed objects that sample buffers, block buffers and pixel buffers carry. */
export class Attachments {
  private readonly bearers = new Map<number, Map<string, Attachment>>();
  constructor(private readonly host: MediaHost) {}

  async set(target: number, key: number, value: number, mode: number): Promise<void> {
    if (!target || !key || !value) return;
    const { host } = this,
      name = host.text(key),
      held = this.bearers.get(target) ?? new Map<string, Attachment>(),
      previous = held.get(name);
    this.bearers.set(target, held);
    held.set(name, { key: host.retain(key), value: host.retain(value), mode });
    if (previous) await this.drop(previous);
  }
  get(target: number, key: number): Attachment | undefined {
    return key ? this.bearers.get(target)?.get(this.host.text(key)) : undefined;
  }
  /** The value of an attachment by the text of its key, zero when there is none. */
  named(target: number, name: string): number {
    return this.bearers.get(target)?.get(name)?.value ?? 0;
  }
  async remove(target: number, key: number): Promise<void> {
    const found = this.get(target, key);
    if (!found) return;
    this.bearers.get(target)?.delete(this.host.text(key));
    await this.drop(found);
  }
  async clear(target: number): Promise<void> {
    const held = [...(this.bearers.get(target)?.values() ?? [])];
    this.bearers.delete(target);
    for (const attachment of held) await this.drop(attachment);
  }
  /** The attachments of one mode as an owned dictionary, zero when there are none. */
  async dictionary(target: number, mode: number): Promise<number> {
    const { host } = this,
      held = this.inMode(target, mode);
    if (!held.length) return 0;
    const result = await newDictionary(host);
    for (const { key, value } of held) await host.send(result, "setObject:forKey:", [value, key]);
    return result;
  }
  async propagate(source: number, destination: number): Promise<void> {
    for (const { key, value, mode } of this.inMode(source, AttachmentMode.ShouldPropagate))
      await this.set(destination, key, value, mode);
  }
  private inMode(target: number, mode: number): Attachment[] {
    return [...(this.bearers.get(target)?.values() ?? [])].filter((held) => held.mode === mode);
  }
  private async drop({ key, value }: Attachment): Promise<void> {
    await this.host.release(key);
    await this.host.release(value);
  }
}
