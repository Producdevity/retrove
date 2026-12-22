import type { ActionObjects } from "../actions/action-objects";
import { mapObjects, type ActionSpec } from "../actions/spec";
import { SkClass } from "../constants";
import type { SkHost } from "../host";
import { SkCoder } from "./coder";
import { isFields } from "./fields";

const CLASS = SkClass.Action;

/** Whether decoded fields have the shape every action shares; only this runtime writes them. */
const isSpec = (value: unknown): value is ActionSpec =>
  isFields(value) &&
  typeof value["duration"] === "number" &&
  typeof value["speed"] === "number" &&
  typeof value["timing"] === "number" &&
  isFields(value["body"]) &&
  typeof value["body"]["kind"] === "string";

/** Archives actions, except those with blocks, which no archive can hold. */
export function installActionCoding(host: SkHost, actions: ActionObjects): void {
  host.method(CLASS, false, "encodeWithCoder:", async (self, args) => {
    const coder = new SkCoder(host, args(0));
    const objects: number[] = [];
    const spec = mapObjects(
      actions.spec(self),
      (object) => objects.push(object) - 1,
      () => host.invalid("An SKAction that runs a block cannot be archived"),
    );
    await coder.setFields({ spec });
    await coder.setArray("retrove.objects", objects);
  });
  host.method(CLASS, false, "initWithCoder:", async (self, args) => {
    const coder = new SkCoder(host, args(0)),
      { spec } = await coder.fields(CLASS),
      objects = await coder.array("retrove.objects");
    if (!isSpec(spec)) throw new Error("The SKAction archive is damaged");
    actions.attach(
      self,
      mapObjects(
        spec,
        (index) => objects[index] ?? 0,
        (block) => block,
      ),
      { objects: [...objects] },
    );
    return self;
  });
}
