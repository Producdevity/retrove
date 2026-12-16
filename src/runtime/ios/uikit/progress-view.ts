import { GeometryField, floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import type { UIKitHost } from "./host";

const CLASS = "UIProgressView";
/** The fixed height before iOS 7, and the default width. */
const HEIGHT = 9;
const WIDTH = 150;
const HALF = 0.5;
const Paint = {
  Track: "rgba(255,255,255,0.75)",
  Border: "rgba(0,0,0,0.45)",
  Fill: "rgb(49,109,196)",
} as const;
interface ProgressHost extends UIKitHost {
  /** A UIColor as a CSS color. */
  css(color: number): string | undefined;
}
type Canvas = Pick<
  CanvasRenderingContext2D,
  | "fillStyle"
  | "strokeStyle"
  | "beginPath"
  | "roundRect"
  | "fill"
  | "stroke"
  | "clip"
  | "save"
  | "restore"
  | "fillRect"
>;

/** UIProgressView: a rounded track filled from the left up to its progress. */
export function installProgressViews(host: ProgressHost) {
  host.hostClass(CLASS, "UIView");
  const known = new Set<number>();
  const values = installInstanceValues(
    host,
    CLASS,
    {
      objects: ["progressTintColor", "trackTintColor", "progressImage", "trackImage"],
      words: { progressViewStyle: 0 },
    },
    async (self) => {
      known.delete(self);
      await host.deallocateView(self);
    },
  );
  const progress = (self: number) => floatFromBits(values.get(self, "progress"));
  const start = (self: number, x: number, y: number, width: number): number => {
    known.add(self);
    return host.setFrame(self, [x, y, width, HEIGHT]);
  };
  host.method(CLASS, false, "init", (self) => start(self, 0, 0, WIDTH));
  host.method(CLASS, false, "initWithProgressViewStyle:", (self, args) => {
    values.set(self, "progressViewStyle", args(Argument.First));
    return start(self, 0, 0, WIDTH);
  });
  host.method(CLASS, false, "initWithFrame:", (self, args) =>
    start(
      self,
      floatFromBits(args(GeometryField.X)),
      floatFromBits(args(GeometryField.Y)),
      floatFromBits(args(GeometryField.Width)),
    ),
  );
  host.method(CLASS, false, "progress", (self) => values.get(self, "progress"));
  for (const selector of ["setProgress:", "setProgress:animated:"])
    host.method(CLASS, false, selector, (self, args) => {
      known.add(self);
      const value = Math.min(1, Math.max(0, floatFromBits(args(Argument.First)) || 0));
      values.set(self, "progress", floatBits(value));
      host.view(self).needsDisplay = true;
    });
  return {
    has: (self: number) => known.has(self),
    draw(self: number, canvas: Canvas): void {
      const [x, y, width, height] = host.view(self).bounds;
      const color = (name: string, fallback: string) =>
        host.css(values.get(self, name)) ?? fallback;
      canvas.save();
      canvas.beginPath();
      canvas.roundRect(x + HALF, y + HALF, width - 1, height - 1, (height - 1) * HALF);
      canvas.fillStyle = color("trackTintColor", Paint.Track);
      canvas.strokeStyle = Paint.Border;
      canvas.fill();
      canvas.stroke();
      canvas.clip();
      canvas.fillStyle = color("progressTintColor", Paint.Fill);
      canvas.fillRect(x, y, width * progress(self), height);
      canvas.restore();
    },
  };
}
