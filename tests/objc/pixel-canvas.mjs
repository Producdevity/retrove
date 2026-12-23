/** A document whose canvases keep real pixels, for tests that look at what was drawn. */
const IDENTITY = [1, 0, 0, 1, 0, 0];
const multiply = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];
const inverse = ([a, b, c, d, e, f]) => { const n = a * d - b * c; return [d / n, -b / n, -c / n, a / n, (c * f - d * e) / n, (b * e - a * f) / n]; };
const CURVE_STEPS = 24, TURN = Math.PI * 2;

/** The channels of a CSS color, each from 0 to 1. */
function channels(style) {
  if (style.stops) return channels(style.stops.at(-1));
  if (style.startsWith('#')) return [1, 3, 5].map(at => parseInt(style.slice(at, at + 2), 16) / 255).concat(1);
  const [r = 0, g = 0, b = 0, a = 1] = (style.match(/[\d.]+%?/g) ?? []).map(part => part.endsWith('%') ? parseFloat(part) / 100 : Number(part));
  return [r / 255, g / 255, b / 255, a];
}
const distance = ([px, py], [ax, ay], [bx, by]) => {
  const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
/** The winding number of closed outlines around a point. */
function winding(paths, x, y) {
  let turns = 0, crossings = 0;
  for (const points of paths)
    points.forEach(([x1, y1], index) => {
      const [x2, y2] = points[(index + 1) % points.length];
      if (y1 <= y === y2 <= y || x >= (x2 - x1) * (y - y1) / (y2 - y1) + x1) return;
      crossings++;
      turns += y2 > y1 ? 1 : -1;
    });
  return {turns, crossings};
}

class PixelContext {
  constructor(canvas) {
    Object.assign(this, {canvas, font:'', fillStyle:'#000000', strokeStyle:'#000000', lineWidth:1, globalAlpha:1, globalCompositeOperation:'source-over', lineCap:'butt', lineJoin:'miter', matrix:IDENTITY, clipping:undefined, saved:[], paths:[]});
  }
  save() { const {saved, paths, canvas, ...state} = this; saved.push(state); }
  restore() { Object.assign(this, this.saved.pop()); }
  transform(...m) { this.matrix = multiply(this.matrix, m); }
  setTransform(...m) { this.matrix = m.length === 1 ? ['a', 'b', 'c', 'd', 'e', 'f'].map(key => m[0][key]) : m.length ? m : IDENTITY; }
  resetTransform() { this.matrix = IDENTITY; }
  getTransform() { const [a, b, c, d, e, f] = this.matrix; return {a, b, c, d, e, f}; }
  translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
  scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
  rotate(angle) { this.transform(Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0); }
  beginPath() { this.paths = []; }
  moveTo(x, y) { this.paths.push(Object.assign([apply(this.matrix, x, y)], {start:[x, y]})); this.at = [x, y]; }
  lineTo(x, y) { if (!this.paths.length) { this.moveTo(x, y); return; } this.paths.at(-1).push(apply(this.matrix, x, y)); this.at = [x, y]; }
  closePath() { const path = this.paths.at(-1); if (path) { path.closed = true; this.at = path.start; } }
  bezierCurveTo(x1, y1, x2, y2, x, y) {
    const [x0, y0] = this.at;
    for (let step = 1; step <= CURVE_STEPS; step++) {
      const t = step / CURVE_STEPS, s = 1 - t;
      const mix = (a, b, c, d) => s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d;
      this.lineTo(mix(x0, x1, x2, x), mix(y0, y1, y2, y));
    }
  }
  quadraticCurveTo(cx, cy, x, y) { const [x0, y0] = this.at; this.bezierCurveTo(x0 + (cx - x0) * 2 / 3, y0 + (cy - y0) * 2 / 3, x + (cx - x) * 2 / 3, y + (cy - y) * 2 / 3, x, y); }
  ellipse(x, y, across, down, turn, from, to) {
    for (let step = 0; step <= CURVE_STEPS * 2; step++) {
      const angle = from + (to - from) * step / (CURVE_STEPS * 2), [u, v] = [Math.cos(angle) * across, Math.sin(angle) * down];
      const point = [x + u * Math.cos(turn) - v * Math.sin(turn), y + u * Math.sin(turn) + v * Math.cos(turn)];
      if (step || this.paths.length) this.lineTo(...point); else this.moveTo(...point);
    }
  }
  arc(x, y, radius, from, to) { this.ellipse(x, y, radius, radius, 0, from, Math.min(to, from + TURN)); }
  /** Corners stay sharp. */
  arcTo(x, y) { this.lineTo(x, y); }
  rect(x, y, width, height) { this.moveTo(x, y); this.lineTo(x + width, y); this.lineTo(x + width, y + height); this.lineTo(x, y + height); this.closePath(); }
  inside(rule) { const paths = this.paths.map(points => [...points]); return (x, y) => { const {turns, crossings} = winding(paths, x, y); return rule === 'evenodd' ? crossings % 2 === 1 : turns !== 0; }; }
  clip(rule) { const inside = this.inside(rule), before = this.clipping; this.clipping = before ? (x, y) => before(x, y) && inside(x, y) : inside; }
  /** Colors every pixel around `paths` whose center `shade` has a color for. */
  paint(paths, reach, shade) {
    const {width, height, pixels} = this.canvas, [across, down] = [0, 1].map(axis => paths.flat().map(point => point[axis]));
    const limits = (values, end) => [Math.max(0, Math.floor(Math.min(...values) - reach)), Math.min(end, Math.ceil(Math.max(...values) + reach))];
    const [left, right] = limits(across, width), [top, bottom] = limits(down, height);
    for (let y = top; y < bottom; y++)
      for (let x = left; x < right; x++) {
        const [r, g, b, a] = shade(x + 0.5, y + 0.5) ?? [0, 0, 0, 0], alpha = a * this.globalAlpha;
        if (!alpha || this.clipping && !this.clipping(x + 0.5, y + 0.5)) continue;
        const at = (y * width + x) * 4, under = pixels[at + 3] / 255 * (1 - alpha), total = alpha + under;
        [r, g, b].forEach((value, index) => { pixels[at + index] = (value * alpha * 255 + pixels[at + index] * under) / total; });
        pixels[at + 3] = total * 255;
      }
  }
  fill(rule) { const inside = this.inside(rule), color = channels(this.fillStyle); this.paint(this.paths, 0, (x, y) => inside(x, y) ? color : undefined); }
  stroke() {
    const back = inverse(this.matrix), color = channels(this.strokeStyle), reach = this.lineWidth / 2, [a, b, c, d] = this.matrix;
    const lines = this.paths.map(points => (points.closed ? [...points, points[0]] : points).map(([x, y]) => apply(back, x, y)));
    this.paint(this.paths, reach * Math.hypot(a, b, c, d), (x, y) => { const at = apply(back, x, y); return lines.some(points => points.some((to, index) => index && distance(at, points[index - 1], to) <= reach)) ? color : undefined; });
  }
  corners(x, y, width, height) { return [[[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(corner => apply(this.matrix, ...corner))]; }
  fillRect(...rect) { const corners = this.corners(...rect), color = channels(this.fillStyle); this.paint(corners, 0, (x, y) => winding(corners, x, y).turns ? color : undefined); }
  strokeRect() {}
  clearRect(...rect) {
    const corners = this.corners(...rect), {width, height, pixels} = this.canvas;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (winding(corners, x + 0.5, y + 0.5).turns) pixels.fill(0, (y * width + x) * 4, (y * width + x + 1) * 4);
  }
  drawImage(source, ...rect) {
    const {width, height, pixels} = source;
    const [sx, sy, sw, sh, dx, dy, dw, dh] = rect.length === 8 ? rect : [0, 0, width, height, rect[0], rect[1], rect[2] ?? width, rect[3] ?? height];
    const back = inverse(this.matrix);
    this.paint(this.corners(dx, dy, dw, dh), 0, (x, y) => {
      const [u, v] = apply(back, x, y), column = Math.floor(sx + (u - dx) / dw * sw), row = Math.floor(sy + (v - dy) / dh * sh);
      if (u < dx || v < dy || u >= dx + dw || v >= dy + dh || column < 0 || row < 0 || column >= width || row >= height) return undefined;
      const at = (row * width + column) * 4;
      return [0, 1, 2, 3].map(index => pixels[at + index] / 255);
    });
  }
  createImageData(width, height) { return {width, height, data:new Uint8ClampedArray(width * height * 4)}; }
  putImageData({width, height, data}, x, y) { for (let row = 0; row < height; row++) this.canvas.pixels.set(data.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * this.canvas.width + x) * 4); }
  getImageData(x, y, width, height) {
    const image = this.createImageData(width, height);
    for (let row = 0; row < height; row++) image.data.set(this.canvas.pixels.subarray(((y + row) * this.canvas.width + x) * 4, ((y + row) * this.canvas.width + x + width) * 4), row * width * 4);
    return image;
  }
  createRadialGradient() { const stops = []; return {stops, addColorStop: (_, color) => stops.push(color)}; }
  setLineDash() {}
  measureText(text) { const size = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 10); return {width:text.length * size / 2, actualBoundingBoxLeft:0, actualBoundingBoxRight:text.length * size / 2, actualBoundingBoxAscent:size * 0.7, actualBoundingBoxDescent:size * 0.2}; }
  fillText() {}
}

export function pixelPage() {
  const canvases = [];
  const createElement = () => {
    const sizes = {width:300, height:150}, canvas = Object.assign(new EventTarget(), {style:{}, remove: () => {}, pixels:new Uint8ClampedArray(300 * 150 * 4)});
    for (const side of ['width', 'height'])
      Object.defineProperty(canvas, side, {get: () => sizes[side], set: value => { sizes[side] = value; canvas.pixels = new Uint8ClampedArray(sizes.width * sizes.height * 4); }});
    const context = new PixelContext(canvas);
    canvas.getContext = () => context;
    canvases.push(canvas);
    return canvas;
  };
  /** The red, green, blue and alpha bytes of a pixel. */
  const pixel = ({pixels, width}, x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x + 1) * 4)];
  return {document:Object.assign(new EventTarget(), {createElement, hidden:false}), canvases, pixel};
}
