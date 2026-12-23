import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { spriteKitHost } from "../../spritekit/host";
import { installAnimators } from "./animator-bindings";
import {
  installBehaviors,
  installForces,
  installMaterials,
  installSnap,
} from "./behavior-bindings";
import { installAttachments, installCollisions } from "./contact-bindings";
import { Dynamics } from "./host";

/** UIKit Dynamics, on the physics engine that SpriteKit uses. */
export function install({ core, service }: FrameworkHost): FrameworkExports {
  const dynamics = new Dynamics(spriteKitHost(core, service));
  installBehaviors(dynamics);
  installForces(dynamics);
  installSnap(dynamics);
  installMaterials(dynamics);
  installCollisions(dynamics);
  installAttachments(dynamics);
  installAnimators(dynamics);
  return {};
}
