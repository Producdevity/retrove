import { Argument, type GuestArguments } from "../objc/host";
import type { AnnotationControl } from "./annotation-control";
import { MapClass, OverlayLevel } from "./constants";
import type { MapHost } from "./host";
import { bounding, containsPoint, inset, isNull } from "./map-rect";
import type { Maps, MapState, PlacedOverlay } from "./map-state";
import type { OverlayControl } from "./overlay-control";
import type { RegionControl } from "./region-control";
import { floatsMethod } from "../spritekit/host";
import { rectAt } from "./values";

const { View: MAP } = MapClass;
/** The room around annotations shown together, as a part of the area they cover. */
const SHOWN_MARGIN = 0.1;
/** The least distance a map shows around a single annotation, in map points. */
const SHOWN_MINIMUM = 4096;

export function installAnnotationMethods(
  host: MapHost,
  maps: Maps,
  control: RegionControl,
  annotations: AnnotationControl,
): void {
  const method = (
    selector: string,
    act: (state: MapState, args: GuestArguments) => number | Promise<number> | Promise<void>,
  ): void => host.method(MAP, false, selector, (self, args) => act(maps.get(self), args));
  const addAll = async (state: MapState, array: number): Promise<void> => {
    for (const annotation of [...host.items(array)]) await annotations.add(state, annotation);
  };
  method("annotations", (state) => host.array(state.annotations.map((each) => each.annotation)));
  method("addAnnotation:", (state, args) => annotations.add(state, args(Argument.First)));
  method("addAnnotations:", (state, args) => addAll(state, args(Argument.First)));
  method("removeAnnotation:", (state, args) => annotations.remove(state, args(Argument.First)));
  method("removeAnnotations:", async (state, args) => {
    for (const annotation of [...host.items(args(Argument.First))])
      await annotations.remove(state, annotation);
  });
  method("annotationsInMapRect:", (state, args) => {
    const rect = rectAt(args),
      inside = state.annotations.filter(({ point }) => containsPoint(rect, point));
    return host.create("NSSet", "setWithArray:", [
      host.array(inside.map(({ annotation }) => annotation)),
    ]);
  });
  method("viewForAnnotation:", (state, args) => state.entry(args(Argument.First))?.view ?? 0);
  method("dequeueReusableAnnotationViewWithIdentifier:", (state, args) =>
    annotations.dequeue(state, host.text(args(Argument.First))),
  );
  method("selectedAnnotations", (state) => host.array(state.selected ? [state.selected] : []));
  method("selectAnnotation:animated:", (state, args) =>
    annotations.select(state, args(Argument.First)),
  );
  method("setSelectedAnnotations:", async (state, args) => {
    const [first] = host.items(args(Argument.First));
    if (first) await annotations.select(state, first);
    else await annotations.deselect(state);
  });
  method("deselectAnnotation:animated:", async (state, args) => {
    const annotation = args(Argument.First);
    if (annotation && annotation === state.selected) await annotations.deselect(state);
  });
  method("showAnnotations:animated:", async (state, args) => {
    const array = args(Argument.First);
    await addAll(state, array);
    const shown = host.items(array).flatMap((each) => state.entry(each)?.point ?? []);
    const bounds = bounding(shown);
    if (isNull(bounds)) return;
    const margin = Math.max(SHOWN_MINIMUM, Math.max(bounds.width, bounds.height) * SHOWN_MARGIN);
    await maps.resized(state);
    await control.show(state, inset(bounds, -margin, -margin), Boolean(args(Argument.Second)));
  });
  floatsMethod(host, MAP, false, "annotationVisibleRect", async (self) => {
    const { viewport } = await maps.measured(self);
    return [0, 0, viewport.width, viewport.height];
  });
}

export function installOverlayMethods(
  host: MapHost,
  maps: Maps,
  overlays: OverlayControl,
  changed: (state: MapState) => void,
): void {
  const { AboveRoads, AboveLabels } = OverlayLevel;
  const method = (
    selector: string,
    act: (state: MapState, args: GuestArguments) => number | void | Promise<void>,
  ): void => host.method(MAP, false, selector, (self, args) => act(maps.get(self), args));
  const pointers = (entries: readonly PlacedOverlay[]): number =>
    host.array(entries.map(({ overlay }) => overlay));
  const find = (state: MapState, overlay: number): number =>
    state.overlays.findIndex((each) => each.overlay === overlay);
  /** Inserts at an index among the overlays of the level. */
  const insert = (state: MapState, overlay: number, level: number, index?: number): void => {
    const before = state.overlays.filter((each) => each.level < level).length;
    overlays.insert(state, overlay, level, index === undefined ? undefined : before + index);
    changed(state);
  };
  method("overlays", (state) => pointers(state.overlays));
  method("overlaysInLevel:", (state, args) =>
    pointers(state.overlays.filter(({ level }) => level === args(Argument.First))),
  );
  method("addOverlay:", (state, args) => insert(state, args(Argument.First), AboveLabels));
  method("addOverlay:level:", (state, args) =>
    insert(state, args(Argument.First), args(Argument.Second)),
  );
  for (const selector of ["addOverlays:", "addOverlays:level:"])
    method(selector, (state, args) => {
      const level = selector === "addOverlays:" ? AboveLabels : args(Argument.Second);
      for (const overlay of host.items(args(Argument.First))) insert(state, overlay, level);
    });
  method("insertOverlay:atIndex:", (state, args) =>
    insert(
      state,
      args(Argument.First),
      AboveLabels,
      Math.max(
        0,
        args(Argument.Second) - state.overlays.filter(({ level }) => level === AboveRoads).length,
      ),
    ),
  );
  method("insertOverlay:atIndex:level:", (state, args) =>
    insert(state, args(Argument.First), args(Argument.Third), args(Argument.Second)),
  );
  for (const [selector, step] of [
    ["insertOverlay:aboveOverlay:", 1],
    ["insertOverlay:belowOverlay:", 0],
  ] as const)
    method(selector, (state, args) => {
      const index = find(state, args(Argument.Second)),
        sibling = state.overlays[index];
      if (!sibling) return;
      overlays.insert(state, args(Argument.First), sibling.level, index + step);
      changed(state);
    });
  method("exchangeOverlayAtIndex:withOverlayAtIndex:", async (state, args) => {
    overlays.exchange(state, args(Argument.First), args(Argument.Second));
    await maps.redraw(state);
  });
  method("exchangeOverlay:withOverlay:", async (state, args) => {
    overlays.exchange(state, find(state, args(Argument.First)), find(state, args(Argument.Second)));
    await maps.redraw(state);
  });
  method("removeOverlay:", (state, args) => overlays.remove(state, args(Argument.First)));
  method("removeOverlays:", async (state, args) => {
    for (const overlay of [...host.items(args(Argument.First))])
      await overlays.remove(state, overlay);
  });
  for (const [selector, isView] of [
    ["rendererForOverlay:", false],
    ["viewForOverlay:", true],
  ] as const)
    method(selector, (state, args) => {
      const entry = state.overlays[find(state, args(Argument.First))];
      return entry?.isView === isView ? entry.renderer : 0;
    });
}
