import { floatBits } from "../../abi/scalars";
import type { SkHost } from "../host";
import type { NodeFinder } from "../nodes/bindings";
import type { Sprites } from "../nodes/sprite-bindings";
import { removeFromParent } from "../nodes/tree";
import type { ActionEnvironment } from "./runner";
import type { Sounds } from "./sounds";
import type { ActionSpec } from "./spec";
import { copySpec } from "./spec";
import type { ActionScheduler } from "./scheduler";

/** What running actions do through the app, the node tree and other frameworks. */
export function actionEnvironment(
  host: SkHost,
  finder: NodeFinder,
  sprites: Sprites,
  sounds: Sounds,
  scheduler: () => ActionScheduler,
): ActionEnvironment {
  return {
    async callBlock(block, queue) {
      if (queue) await host.core.late.dispatch().enqueue(queue, block, []);
      else await host.callBlock(block, []);
    },
    async callCustom(block, { pointer }, elapsed) {
      await host.callBlock(block, [pointer, floatBits(elapsed)]);
    },
    async perform(target, selector) {
      await host.send(target, selector);
    },
    async removeFromParent(node) {
      // A particle has no SKNode; its emitter removes it once it is hidden.
      if (node.pointer) await removeFromParent(host, node);
      else node.hidden = true;
    },
    setTexture: (node, texture, resize) => sprites.setTexture(node, texture, resize),
    async runOnChild(node, name, action: ActionSpec, source) {
      for (const child of finder.find(node, name)) {
        await scheduler().run(child, copySpec(action), { action: source });
        return;
      }
    },
    playSound: (file) => sounds.play(file),
  };
}
