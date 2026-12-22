import type { Point } from "../../uikit/touch/view-data";
import { HALF, ScaleMode } from "../constants";
import { Matrix } from "../nodes/matrix";
import type { NodeState, SceneContent } from "../nodes/node-state";

export interface Extent {
  readonly width: number;
  readonly height: number;
}
/** How many view points a scene point covers along each axis. */
export function sceneScale(scene: SceneContent, view: Extent): [number, number] {
  const x = scene.width ? view.width / scene.width : 1,
    y = scene.height ? view.height / scene.height : 1;
  switch (scene.scaleMode) {
    case ScaleMode.AspectFill:
      return [Math.max(x, y), Math.max(x, y)];
    case ScaleMode.AspectFit:
      return [Math.min(x, y), Math.min(x, y)];
    default:
      return [x, y];
  }
}
/** Writes the transform from the scene's own space, y upwards, to the view's, y downwards. */
export function placeScene(scene: SceneContent, view: Extent, target: Matrix): Matrix {
  const [x, y] = sceneScale(scene, view);
  const left = (view.width - scene.width * x) * HALF,
    bottom = (view.height - scene.height * y) * HALF;
  return target.set(
    x,
    0,
    0,
    -y,
    left + scene.anchorX * scene.width * x,
    view.height - bottom - scene.anchorY * scene.height * y,
  );
}
/** The transform from a scene node's coordinates to its view's. */
export function sceneToView(node: NodeState, scene: SceneContent, view: Extent): Matrix {
  const matrix = placeScene(scene, view, new Matrix());
  return node.placeIn(matrix, matrix);
}
export function mapPoint(matrix: Matrix | undefined, [x, y]: Readonly<Point>): Point {
  return matrix ? [matrix.mapX(x, y), matrix.mapY(x, y)] : [x, y];
}
