import type { NodeState } from "../nodes/node-state";

/** Where a node is in its scene. Unlike a matrix, this keeps full turns and mirroring apart. */
export class Pose {
  x = 0;
  y = 0;
  angle = 0;
  scaleX = 1;
  scaleY = 1;

  set(x: number, y: number, angle: number, scaleX: number, scaleY: number): this {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.scaleX = scaleX;
    this.scaleY = scaleY;
    return this;
  }
  copy(from: Readonly<Pose>): this {
    return this.set(from.x, from.y, from.angle, from.scaleX, from.scaleY);
  }
  samePlace(other: Readonly<Pose>): boolean {
    return this.x === other.x && this.y === other.y && this.angle === other.angle;
  }
  sameScale(other: Readonly<Pose>): boolean {
    return this.scaleX === other.scaleX && this.scaleY === other.scaleY;
  }
  /** Which way positive rotations below this pose turn in the scene. */
  get #turn(): number {
    return this.scaleX * this.scaleY < 0 ? -1 : 1;
  }
  /** Reads the place of a node in the coordinates of its root. */
  read({ parent, x, y, rotation, xScale, yScale }: NodeState): this {
    if (!parent) return this.set(0, 0, 0, 1, 1);
    this.read(parent);
    const { angle, scaleX, scaleY } = this,
      cosine = Math.cos(angle),
      sine = Math.sin(angle),
      left = x * scaleX,
      up = y * scaleY;
    return this.set(
      this.x + left * cosine - up * sine,
      this.y + left * sine + up * cosine,
      angle + rotation * this.#turn,
      scaleX * xScale,
      scaleY * yScale,
    );
  }
  /** Puts a node below this pose at a place in the scene, turned further by `turned`. */
  place(node: NodeState, x: number, y: number, turned: number): void {
    const cosine = Math.cos(this.angle),
      sine = Math.sin(this.angle),
      acrossX = x - this.x,
      acrossY = y - this.y;
    // Nothing below a parent without extent can be anywhere else.
    if (this.scaleX === 0 || this.scaleY === 0) return;
    node.x = (acrossX * cosine + acrossY * sine) / this.scaleX;
    node.y = (acrossY * cosine - acrossX * sine) / this.scaleY;
    node.rotation += turned * this.#turn;
  }
}
