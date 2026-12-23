import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { ControllerKey, installContext } from "./context";
import { Transitions } from "./modal-transitions";
import { installPercentDriven } from "./percent-driven";

/** Presentations and dismissals that an app animates itself. */
export function install({ core, service }: FrameworkHost): FrameworkExports {
  const { controllerTree } = core.late.input();
  const transitions = new Transitions(service, core, controllerTree);
  controllerTree.transitions = transitions;
  installContext(service, core, transitions);
  installPercentDriven(service, transitions);
  return {
    strings: new Map([
      ["_UITransitionContextFromViewControllerKey", ControllerKey.From],
      ["_UITransitionContextToViewControllerKey", ControllerKey.To],
    ]),
  };
}
