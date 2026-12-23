import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import type { TextStylesHost } from "./styles";

const TAB = "NSTextTab";
/** NSTextTab's class method for the stops of a style that sets none. */
export const DEFAULT_STOPS = "_defaultTabStops";

/** The tabStops of paragraph styles: an array the style keeps a copy of. */
export function installTabStops(host: TextStylesHost, className: string, mutable: string) {
  const arrays = new Map<number, number>();
  const drop = async (self: number): Promise<void> => {
    const array = arrays.get(self);
    arrays.delete(self);
    if (array) await host.release(array);
  };
  host.method(className, false, "tabStops", async (self) => {
    const array = arrays.get(self);
    return array ?? host.send(await host.loadClass(TAB), DEFAULT_STOPS);
  });
  host.method(mutable, false, "setTabStops:", async (self, args) => {
    const value = args(Argument.First);
    const copy = value ? objectResult(await host.send(value, "copy")) : 0;
    await drop(self);
    if (copy) arrays.set(self, copy);
  });
  return {
    drop,
    get: (self: number) => arrays.get(self),
    copy: (from: number, to: number) => {
      const array = arrays.get(from);
      if (array) arrays.set(to, host.retain(array));
    },
  };
}
