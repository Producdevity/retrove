import type { ObjcCore } from "../objc/core";
import type { ServiceHost } from "../services/host";
import { glkHost } from "./host";
import { installBaseEffect } from "./effect/base-effect";
import { installTextureLoader } from "./texture/loader";
import { installGLKView } from "./view";
import { installGLKViewController } from "./view-controller";

/** GLKit: views, view controllers, texture loading and the base effect. */
export function installGLKit(core: ObjcCore, service: ServiceHost): void {
  const host = glkHost(core, service);
  installGLKView(host);
  installGLKViewController(host);
  installTextureLoader(host);
  core.late.bindings.effects = installBaseEffect(host);
}
