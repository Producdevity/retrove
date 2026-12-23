import { installActivityIndicators } from "../activity-indicator";
import { installAnimationGroups } from "../animation/groups";
import { installActionSheets, installAlerts } from "../alerts/bindings";
import { installBezierPaths } from "../bezier/bezier-path";
import { installButtons } from "../button-host";
import { installControls } from "../control-host";
import { installLabels } from "../label-host";
import { installNavigation } from "../navigation/controller";
import { installPageControls } from "../page-control/bindings";
import { installPickers } from "../picker/bindings";
import { installSegmentedControls } from "../segmented-control/bindings";
import { installProgressViews } from "../progress-view";
import { installSwitches, tintCss } from "../switch";
import { installValueControls } from "../value-control";
import { installToolbars } from "../toolbar/bindings";
import type { TouchControlHost, TouchUiHost } from "./ui-host";
import type { UiContext } from "./context";
import { classPointer, NO_ARGUMENTS } from "./context";
import { callImplementation } from "../../objc/registrars";

const VIEW_CLASS = "UIViewController";

export function installPrimaryWidgets(ctx: UiContext, uiHost: TouchUiHost): void {
  const { services, helpers, getCoreGraphics, phoneScreen } = ctx;
  services.animationGroups.set(
    installAnimationGroups({
      ...uiHost,
      thread: helpers.thread,
      now: helpers.now,
      selectorName: ctx.selectorName,
    }),
  );
  const alertHost = { ...uiHost, responds: helpers.responds };
  services.alerts.set(installAlerts(alertHost));
  services.actionSheets.set(installActionSheets(alertHost));
  installBezierPaths({ ...uiHost, coreGraphics: getCoreGraphics });
  services.textViews.set(
    installLabels(
      {
        ...uiHost,
        selector: ctx.selector,
        linkedText: ctx.linkedText,
        lookup: ctx.lookup,
        callBlock: ctx.callBlock,
        withWords: ctx.withWords,
        loadClass: ctx.loadClass,
      },
      (draw) => getCoreGraphics()?.drawCurrent(draw) ?? false,
    ),
  );
  services.pickerViews.set(
    installPickers({
      ...uiHost,
      screenWidth: () => phoneScreen.width,
      responds: helpers.responds,
      touchPoint: helpers.touchPoint,
    }),
  );
}

export function installControlWidgets(
  ctx: UiContext,
  uiHost: TouchUiHost,
  host: TouchControlHost,
): void {
  const { services, helpers, kit, collections, state } = ctx;
  const images = services.imageViews.get();
  const labels = services.textViews.get();
  const rgba = (color: number) => services.uiColors.peek()?.rgba(color);
  const controls = installControls(host);
  services.controls.set(controls);
  installButtons(
    {
      ...host,
      adjustImage: (pointer, brightness, opacity) => {
        kit.data(pointer).imageAdjustment = { brightness, opacity };
      },
      imageSize: (image) => images.size(image),
      labelSize: (label, width) => labels.size(label, width),
    },
    controls,
  );
  const toolbars = installToolbars({
    ...host,
    elements: collections.items,
    rgba,
    imageSize: (image) => images.size(image),
    drawImage: (...args) => {
      images.drawImage(...args);
    },
    touchPoint: helpers.touchPoint,
    customize: async (bar, items) => {
      if (services.appearance.get().inWindow(bar))
        for (const item of items) await services.appearances.get().apply(item, bar);
    },
  });
  services.toolbars.set(toolbars);
  services.controllerTree.set(
    installNavigation({
      ...host,
      selector: ctx.selector,
      elements: collections.items,
      bars: toolbars,
      keyWindow: () => state.window,
      callBlock: ctx.callBlock,
      array: collections.array,
      deallocController: async (self) => {
        await callImplementation(
          ctx.lookup(classPointer(ctx.names, VIEW_CLASS), "dealloc"),
          self,
          NO_ARGUMENTS,
        );
      },
    }),
  );
  installActivityIndicators(uiHost);
  services.segmentedControls.set(
    installSegmentedControls(
      {
        ...host,
        elements: collections.items,
        isString: (pointer) => !!ctx.lookup(ctx.read(pointer), "UTF8String"),
        rgba,
        imageSize: (image) => images.size(image),
        drawImage: (...args) => {
          images.drawImage(...args);
        },
        touchPoint: helpers.touchPoint,
      },
      controls,
    ),
  );
  services.switches.set(installSwitches({ ...host, rgba }, controls));
  installValueWidgets(ctx, host, controls);
  services.progressViews.set(
    installProgressViews({ ...uiHost, css: (color) => (color ? tintCss(rgba(color)) : undefined) }),
  );
}

function installValueWidgets(
  ctx: UiContext,
  host: TouchControlHost,
  controls: ReturnType<typeof installControls>,
): void {
  const { services, helpers } = ctx;
  const images = services.imageViews.get();
  const rgba = (color: number) => services.uiColors.peek()?.rgba(color);
  services.pageControls.set(
    installPageControls(
      {
        ...host,
        touchPoint: helpers.touchPoint,
        css: (color) => (color ? tintCss(rgba(color)) : undefined),
      },
      controls,
    ),
  );
  services.valueControls.set(
    installValueControls(
      {
        ...host,
        touchPoint: helpers.touchPoint,
        css: (color) => (color ? tintCss(rgba(color)) : undefined),
        imageSize: (image) => (image ? images.size(image) : [0, 0]),
        drawImage: (...args) => {
          images.drawImage(...args);
        },
      },
      controls,
    ),
  );
}
