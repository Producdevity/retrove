import { floatBits } from "../../abi/scalars";
import { objectResult } from "../host";
import type { TableHost } from "./host";

/** Creates a view of `className` filling `parent` and adds it as a subview; the parent keeps the only reference. */
export async function addSubview(
  host: TableHost,
  parent: number,
  className: string,
): Promise<number> {
  const [, , width, height] = host.view(parent).bounds,
    view = objectResult(
      await host.send(
        host.alloc(host.classNamed(className)),
        "initWithFrame:",
        [0, 0, width, height].map(floatBits),
      ),
    );
  await host.send(parent, "addSubview:", [view]);
  await host.release(view);
  return view;
}
/** Sends a class message and returns the object it answers. */
export async function classObject(
  host: TableHost,
  name: string,
  selector: string,
  args: number[] = [],
): Promise<number> {
  return objectResult(await host.send(host.classNamed(name), selector, args));
}
