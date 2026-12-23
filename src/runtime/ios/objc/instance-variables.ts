const ClassField = { Parent: 4, ReadOnly: 16 } as const;
const ReadOnlyField = { InstanceBytes: 8, Ivars: 28 } as const;
const ListField = { Stride: 0, Count: 4, Items: 8 } as const;
const IvarField = { Offset: 0, Name: 4, Type: 8 } as const;
const MIN_IVAR_BYTES = 20;
const WORD_BYTES = 4;
const MAX_IVARS = 65536;

export interface InstanceReader {
  read(pointer: number): number;
  cString(pointer: number): string;
}
export interface InstanceVariable {
  readonly name: string;
  readonly offset: number;
  /** The Objective-C type encoding. */
  readonly type: string;
}

/** The first instance variable, from the object's class up, with one of the names. */
export function instanceVariable(
  host: InstanceReader,
  self: number,
  names: readonly string[],
): InstanceVariable | undefined {
  for (let cls = host.read(self); cls; cls = host.read(cls + ClassField.Parent)) {
    const info = host.read(cls + ClassField.ReadOnly),
      list = host.read(info + ReadOnlyField.Ivars);
    if (!list) continue;
    const stride = host.read(list + ListField.Stride),
      count = host.read(list + ListField.Count);
    if (stride < MIN_IVAR_BYTES || count > MAX_IVARS)
      throw new Error("Invalid Objective-C ivar list.");
    for (let index = 0; index < count; index++) {
      const ivar = list + ListField.Items + index * stride,
        name = host.cString(host.read(ivar + IvarField.Name));
      if (!names.includes(name)) continue;
      const offset = host.read(host.read(ivar + IvarField.Offset));
      if (offset < WORD_BYTES || offset >= host.read(info + ReadOnlyField.InstanceBytes))
        throw new Error("Instance variable lies outside its object: " + name);
      return { name, offset, type: host.cString(host.read(ivar + IvarField.Type)) };
    }
  }
  return undefined;
}
