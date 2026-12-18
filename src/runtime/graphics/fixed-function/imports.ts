import { floatFromBits } from "../../ios/abi/scalars";
import { GraphicsBridge, GL, type FixedHost } from "./host";
import { FixedPrograms } from "./program";
import { FixedState } from "./state";
import { installMatrices } from "./matrix-bindings";
import { installArrays, prepareArrays } from "./array-bindings";
import { installTextures } from "./texture-bindings";
import { installQueries } from "./queries";
import { installFog } from "./fog";
import { installLighting } from "./lighting";
import { isFixedCapability } from "./capabilities";
import { installClipPlanes } from "./clip-planes";
import { installLightQueries } from "./light-queries";
import { installLogicOp, LogicOpWarnings } from "./logic-op";
import { installShadeModel, ShadeModelWarnings } from "./shade-model";
import { installPoints } from "./point";
import { installPointerQueries } from "./pointer-queries";
import { installTextureCoordinates } from "./texture-coordinates";
import { installTextureQueries } from "./texture-queries";
import { AlphaFunction } from "./texture-environment";
const DrawArguments = { DrawArrays: 3, DrawElements: 4 } as const;
const FIXED_ONE = 0x10000;
const GL_ARGUMENTS = { Comparison: 0, Reference: 1 } as const;
const OES_ALIASES = [
  "BindFramebuffer",
  "BindRenderbuffer",
  "CheckFramebufferStatus",
  "DeleteFramebuffers",
  "DeleteRenderbuffers",
  "FramebufferRenderbuffer",
  "FramebufferTexture2D",
  "GenFramebuffers",
  "GenRenderbuffers",
  "GetFramebufferAttachmentParameteriv",
  "GetRenderbufferParameteriv",
  "IsFramebuffer",
  "IsRenderbuffer",
  "RenderbufferStorage",
  "GenerateMipmap",
  "BlendEquation",
  "BlendEquationSeparate",
  "BlendFuncSeparate",
] as const;
function installBindings(
  bridge: GraphicsBridge,
  current: () => FixedState,
  formats: Map<number, number>,
): void {
  installMatrices(bridge, current);
  installArrays(bridge, current);
  installTextures(bridge, current, formats);
  installQueries(bridge, current);
  installFog(bridge, () => current().fog);
  installLighting(bridge, current);
  installLightQueries(bridge, current);
  installTextureQueries(bridge, current);
  installPointerQueries(bridge, current);
  installTextureCoordinates(bridge, current);
  installPoints(bridge, () => current().point);
  installClipPlanes(bridge, current);
  installLogicOp(bridge, current);
  installShadeModel(bridge, current);
}
function installEnables(bridge: GraphicsBridge, current: () => FixedState): void {
  for (const [name, enabled] of [
    ["Enable", true],
    ["Disable", false],
  ] as const)
    bridge.register(name, (args) => {
      const state = current(),
        cap = args(0);
      if (cap === GL.Texture2D) {
        state.texture().enabled = enabled;
        return undefined;
      }
      if (isFixedCapability(cap)) {
        if (enabled) state.capabilities.add(cap);
        else state.capabilities.delete(cap);
        return undefined;
      }
      return bridge.call(name, [cap]);
    });
  bridge.register("IsEnabled", (args) => {
    const state = current(),
      cap = args(0);
    if (cap === GL.Texture2D) return Number(state.texture().enabled);
    if (isFixedCapability(cap)) return Number(state.capabilities.has(cap));
    return bridge.call("IsEnabled", [cap]);
  });
}
export function installFixedFunction(host: FixedHost): () => void {
  const bridge = new GraphicsBridge(host),
    states = new Map<number, FixedState>(),
    formats = new Map<number, number>(),
    logicOps = new LogicOpWarnings(host.diagnostic),
    shadeModels = new ShadeModelWarnings(host.diagnostic);
  let programs: FixedPrograms | undefined;
  const current = (): FixedState => {
    const id = host.currentContext();
    let state = states.get(id);
    if (!state) {
      state = new FixedState();
      states.set(id, state);
    }
    return state;
  };
  installBindings(bridge, current, formats);
  installEnables(bridge, current);
  const setAlpha = (comparison: number, reference: number): void => {
    if (!Object.values(AlphaFunction).some((value) => value === comparison)) {
      host.error(GL.InvalidEnum);
      return;
    }
    current().alphaFunction = comparison;
    current().alphaReference = Math.max(0, Math.min(1, reference));
  };
  bridge.register("AlphaFunc", (args) =>
    setAlpha(args(GL_ARGUMENTS.Comparison), floatFromBits(args(GL_ARGUMENTS.Reference))),
  );
  bridge.register("AlphaFuncx", (args) =>
    setAlpha(args(GL_ARGUMENTS.Comparison), (args(GL_ARGUMENTS.Reference) | 0) / FIXED_ONE),
  );
  for (const name of ["DrawArrays", "DrawElements"] as const)
    bridge.register(name, (args) => {
      const state = current();
      if (!prepareArrays(bridge, state)) return undefined;
      logicOps.check(state);
      programs ??= new FixedPrograms(host.gl());
      shadeModels.check(state.shadeModel, programs.flatShading);
      programs.apply(
        state.drawState(formats, GL.AlphaTest, {
          drawing: args(0) === GL.Points,
          sprite: GL.PointSprite,
        }),
      );
      return bridge.call(
        name,
        Array.from({ length: DrawArguments[name] }, (_, index) => args(index)),
      );
    });
  for (const name of OES_ALIASES) host.api[`_gl${name}OES`] = host.api[`_gl${name}`];
  return () => {
    programs?.close();
    states.clear();
    formats.clear();
  };
}
