export type Attributes = Map<string, number>;
export interface Run {
  length: number;
  attributes: Attributes;
}
export interface References {
  retain(pointer: number): number;
}
export interface Effective {
  attributes: Attributes;
  start: number;
  length: number;
}

const sameAttributes = (left: Attributes, right: Attributes): boolean =>
  left.size === right.size && [...left].every(([name, value]) => right.get(name) === value);

/**
 * Text with attribute runs. Attribute values are retained objects: whatever the model stops
 * holding is queued in `dropped` for the owner to release.
 */
export class AttributedText {
  text = "";
  runs: Run[] = [];
  readonly dropped: number[] = [];
  constructor(private readonly references: References) {}

  get length(): number {
    return this.text.length;
  }
  takeDropped(): number[] {
    return this.dropped.splice(0);
  }
  private copy(attributes: Attributes): Attributes {
    return new Map([...attributes].map(([name, value]) => [name, this.references.retain(value)]));
  }
  private drop(attributes: Attributes): void {
    this.dropped.push(...attributes.values());
  }
  clear(): void {
    for (const run of this.runs) this.drop(run.attributes);
    this.text = "";
    this.runs = [];
  }
  /** Replaces the whole content with `text` carrying `attributes` (copied and retained). */
  assign(text: string, attributes: Attributes | undefined): void {
    this.clear();
    this.text = text;
    if (text) this.runs = [{ length: text.length, attributes: this.copy(attributes ?? new Map()) }];
  }
  private split(at: number): void {
    let start = 0;
    for (const [index, run] of this.runs.entries()) {
      if (at > start && at < start + run.length) {
        const tail = { length: start + run.length - at, attributes: this.copy(run.attributes) };
        run.length = at - start;
        this.runs.splice(index + 1, 0, tail);
        return;
      }
      start += run.length;
    }
  }
  private merge(): void {
    const merged: Run[] = [];
    for (const run of this.runs) {
      const last = merged[merged.length - 1];
      if (run.length === 0) this.drop(run.attributes);
      else if (last && sameAttributes(last.attributes, run.attributes)) {
        last.length += run.length;
        this.drop(run.attributes);
      } else merged.push(run);
    }
    this.runs = merged;
  }
  private covered(start: number, length: number): Run[] {
    this.split(start);
    this.split(start + length);
    const result: Run[] = [];
    let position = 0;
    for (const run of this.runs) {
      if (position >= start && position < start + length) result.push(run);
      position += run.length;
    }
    return result;
  }
  at(index: number): Effective | undefined {
    let start = 0;
    for (const run of this.runs) {
      if (index < start + run.length)
        return { attributes: run.attributes, start, length: run.length };
      start += run.length;
    }
    return undefined;
  }
  /** The effective range of `name` alone, merging neighbours that share its value. */
  effectiveFor(
    index: number,
    name: string,
  ): { value: number | undefined; start: number; end: number } {
    const here = this.at(index);
    const value = here?.attributes.get(name);
    let start = here?.start ?? 0,
      end = start + (here?.length ?? 0);
    while (start > 0 && this.at(start - 1)?.attributes.get(name) === value)
      start = this.at(start - 1)?.start ?? 0;
    while (end < this.length && this.at(end)?.attributes.get(name) === value)
      end += this.at(end)?.length ?? this.length;
    return { value, start, end };
  }
  /** Copies `[start, start+length)` into `target`, retaining its attribute values. */
  copyInto(target: AttributedText, start: number, length: number): void {
    target.clear();
    target.text = this.text.slice(start, start + length);
    for (const run of this.covered(start, length))
      target.runs.push({ length: run.length, attributes: target.copy(run.attributes) });
    this.merge();
  }
  replace(start: number, length: number, text: string, source?: AttributedText): void {
    const inherit = this.at(length ? start : Math.max(0, start - 1));
    const attributes = this.copy(inherit?.attributes ?? new Map());
    this.split(start);
    this.split(start + length);
    let position = 0,
      from = 0,
      to = 0;
    for (const run of this.runs) {
      if (position < start) from++;
      if (position < start + length) to++;
      position += run.length;
    }
    for (const run of this.runs.slice(from, to)) this.drop(run.attributes);
    const added: Run[] = source
      ? source.runs.map((run) => ({ length: run.length, attributes: this.copy(run.attributes) }))
      : text
        ? [{ length: text.length, attributes }]
        : [];
    if (source || !text) this.drop(attributes);
    this.runs.splice(from, to - from, ...added);
    this.text = this.text.slice(0, start) + text + this.text.slice(start + length);
    this.merge();
  }
  setAttributes(start: number, length: number, attributes: Attributes): void {
    for (const run of this.covered(start, length)) {
      this.drop(run.attributes);
      run.attributes = this.copy(attributes);
    }
    this.merge();
  }
  add(start: number, length: number, attributes: Attributes): void {
    for (const run of this.covered(start, length))
      for (const [name, value] of attributes) {
        const old = run.attributes.get(name);
        if (old !== undefined) this.dropped.push(old);
        run.attributes.set(name, this.references.retain(value));
      }
    this.merge();
  }
  remove(start: number, length: number, name: string): void {
    for (const run of this.covered(start, length)) {
      const old = run.attributes.get(name);
      if (old !== undefined) this.dropped.push(old);
      run.attributes.delete(name);
    }
    this.merge();
  }
  equals(other: AttributedText): boolean {
    return (
      this.text === other.text &&
      this.runs.length === other.runs.length &&
      this.runs.every(
        (run, index) =>
          run.length === other.runs[index]?.length &&
          sameAttributes(run.attributes, other.runs[index]?.attributes ?? new Map()),
      )
    );
  }
}
