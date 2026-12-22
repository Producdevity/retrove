/** A guest reference several objects keep together, given up with the last of them. */
export class Shared {
  private refs = 1;
  constructor(private readonly dispose: () => void) {}
  retain(): this {
    this.refs++;
    return this;
  }
  release(): void {
    if (--this.refs === 0) this.dispose();
  }
}
