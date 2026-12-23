import {concat, applyToPoint, invert} from '../../src/runtime/graphics/core-graphics/affine.ts';
import {strokeOutline} from '../../src/runtime/graphics/core-graphics/path-stroke.ts';
import {flattenPath as flatten} from '../../src/runtime/graphics/core-graphics/path-flatten.ts';

const color = text => {
  if (typeof text !== 'string') return text;
  if (text.startsWith('#')) {
    const digits = text.length === 4 ? [...text.slice(1)].map(d => d + d) : text.slice(1).match(/../g);
    return [...digits.map(d => parseInt(d, 16)), 255];
  }
  const [r = 0, g = 0, b = 0, a = 1] = text.match(/[\d.e-]+/g)?.map(Number) ?? [];
  return [r, g, b, a * 255];
};
const inside = (polygons, x, y, rule) => {
  let winding = 0, crossings = 0;
  for (const points of polygons) points.forEach(([x1, y1], i) => {
    const [x2, y2] = points[(i + 1) % points.length];
    if ((y1 <= y) === (y2 <= y) || x >= x1 + (y - y1) / (y2 - y1) * (x2 - x1)) return;
    crossings++; winding += y1 < y2 ? 1 : -1;
  });
  return rule === 'evenodd' ? crossings % 2 === 1 : winding !== 0;
};
const mixed = {
  multiply: (s, d) => s * d / 255, screen: (s, d) => s + d - s * d / 255, darken: Math.min, lighten: Math.max,
};

/** A canvas that fills whole pixels by their centers: enough of the 2D context to see what is drawn where. */
export class RasterCanvas {
  constructor(width, height) { this.canvas = {width, height, context: this}; this.reset(); }
  reset() {
    const {width, height} = this.canvas;
    this.pixels = new Uint8ClampedArray(width * height * 4);
    Object.assign(this, {matrix: [1, 0, 0, 1, 0, 0], clips: [], stack: [], path: [], fillStyle: '#000', strokeStyle: '#000', globalAlpha: 1,
      globalCompositeOperation: 'source-over', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, dash: [], lineDashOffset: 0,
      font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', imageSmoothingEnabled: true, imageSmoothingQuality: 'low', shadowColor: 'rgba(0,0,0,0)', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0});
  }
  getContext() { return this; }
  static keys = ['matrix', 'clips', 'fillStyle', 'strokeStyle', 'globalAlpha', 'globalCompositeOperation', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'dash', 'lineDashOffset', 'font', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY'];
  save() { this.stack.push(Object.fromEntries(RasterCanvas.keys.map(key => [key, this[key]]))); }
  restore() { Object.assign(this, this.stack.pop()); }
  getTransform() {
    const matrix = this.matrix, [a, b, c, d, e, f] = matrix;
    const of = m => ({a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5], inverse: () => of(invert(m)), transformPoint: ({x, y}) => { const [px, py] = applyToPoint(m, x, y); return {x: px, y: py}; }});
    return of([a, b, c, d, e, f]);
  }
  setTransform(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) { this.matrix = typeof a === 'object' ? [a.a, a.b, a.c, a.d, a.e, a.f] : [a, b, c, d, e, f]; }
  resetTransform() { this.setTransform(); }
  transform(...m) { this.matrix = concat(m, this.matrix); }
  translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
  scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
  rotate(a) { this.transform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0); }
  at(x, y) { return applyToPoint(this.matrix, x, y); }
  beginPath() { this.path = []; }
  moveTo(x, y) { this.path.push({op: 'move', to: this.at(x, y)}); }
  lineTo(x, y) { this.path.push({op: this.path.length ? 'line' : 'move', to: this.at(x, y)}); }
  bezierCurveTo(a, b, c, d, x, y) { this.path.push({op: 'curve', first: this.at(a, b), second: this.at(c, d), to: this.at(x, y)}); }
  quadraticCurveTo(a, b, x, y) { this.path.push({op: 'quad', control: this.at(a, b), to: this.at(x, y)}); }
  closePath() { this.path.push({op: 'close'}); }
  rect(x, y, w, h) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
  ellipse(x, y, rx, ry, _turn, start, end) { for (let i = 0; i <= 48; i++) { const a = start + (end - start) * i / 48; this[i ? 'lineTo' : 'moveTo'](x + rx * Math.cos(a), y + ry * Math.sin(a)); } }
  arc(x, y, r, start, end) { this.ellipse(x, y, r, r, 0, start, end); }
  polygons(path = this.path) { return flatten(path).map(({points}) => points); }
  setLineDash(dash) { this.dash = dash; }
  getLineDash() { return this.dash; }
  clip(...args) {
    const rule = args.find(arg => typeof arg === 'string') ?? 'nonzero', path = args.find(arg => typeof arg === 'object');
    const polygons = this.polygons(path?.under(this.matrix));
    this.clips = [...this.clips, (x, y) => inside(polygons, x, y, rule)];
  }
  fill(...args) {
    const rule = args.find(arg => typeof arg === 'string') ?? 'nonzero', path = args.find(arg => typeof arg === 'object');
    this.cover(this.polygons(path?.under(this.matrix)), rule, this.fillStyle);
  }
  stroke() {
    const [a, b, c, d] = this.matrix, scale = Math.sqrt(Math.abs(a * d - b * c));
    this.cover(strokeOutline(flatten(this.path), {width: Math.max(1, this.lineWidth * scale), cap: this.lineCap, join: this.lineJoin, miterLimit: this.miterLimit}).map(p => p.points ?? p), 'nonzero', this.strokeStyle);
  }
  fillRect(x, y, w, h) { const {path} = this; this.path = []; this.rect(x, y, w, h); this.fill(); this.path = path; }
  strokeRect(x, y, w, h) { const {path} = this; this.path = []; this.rect(x, y, w, h); this.stroke(); this.path = path; }
  clearRect(x, y, w, h) { this.save(); this.globalCompositeOperation = 'destination-out'; this.globalAlpha = 1; this.fillStyle = '#000'; this.fillRect(x, y, w, h); this.restore(); }
  /** Every character is half the font size wide and seven tenths high. */
  measureText(text) { return {width: Array.from(text).length * this.size() / 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: Array.from(text).length * this.size() / 2, actualBoundingBoxAscent: this.size() * 0.7, actualBoundingBoxDescent: 0}; }
  size() { return Number(/([\d.]+)px/.exec(this.font)[1]); }
  fillText(text, x, y) { if (text.trim()) this.fillRect(x, y - this.size() * 0.7, this.measureText(text).width, this.size() * 0.7); }
  strokeText(text, x, y) { this.strokeRect(x, y - this.size() * 0.7, this.measureText(text).width, this.size() * 0.7); }
  gradient(offsetAt) {
    const stops = [], inverse = invert(this.matrix);
    return {addColorStop: (at, value) => void stops.push([at, color(value)]), inverse, paint: (x, y) => {
      const at = offsetAt(...applyToPoint(inverse, x, y)); if (at === undefined) return [0, 0, 0, 0];
      const next = stops.findIndex(([stop]) => stop >= at);
      if (next < 0) return stops.at(-1)[1];
      if (!next) return stops[0][1];
      const [from, first] = stops[next - 1], [to, second] = stops[next];
      return first.map((value, i) => value + (second[i] - value) * (at - from) / (to - from));
    }};
  }
  createLinearGradient(x0, y0, x1, y1) { const dx = x1 - x0, dy = y1 - y0; return this.gradient((x, y) => ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)); }
  createRadialGradient(x0, y0, r0, x1, y1, r1) { return this.gradient((x, y) => (Math.hypot(x - x1, y - y1) - r0) / (r1 - r0)); }
  createPattern({context, width, height}) {
    const {pixels} = context, wrap = (value, size) => (Math.floor(value) % size + size) % size;
    return {tiles: true, sample: (x, y) => { const at = (wrap(y, height) * width + wrap(x, width)) * 4; return [...pixels.slice(at, at + 4)]; }};
  }
  cover(polygons, rule, style) {
    const paint = style?.tiles ? ((inverse) => (x, y) => style.sample(...applyToPoint(inverse, x, y)))(invert(this.matrix)) : typeof style === 'object' ? style.paint : (value => () => value)(color(style));
    this.blend((x, y) => inside(polygons, x, y, rule) ? paint(x, y) : undefined);
  }
  /** Mixes what `source` gives for each pixel center into the canvas. */
  blend(source) {
    const {width, height} = this.canvas, {pixels, globalCompositeOperation: mode} = this;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!this.clips.every(clip => clip(x + 0.5, y + 0.5))) continue;
      const value = source(x + 0.5, y + 0.5), at = (y * width + x) * 4, below = pixels[at + 3] / 255;
      const alpha = (value?.[3] ?? 0) / 255 * this.globalAlpha;
      if (mode === 'destination-in') { pixels[at + 3] = below * alpha * 255; continue; }
      if (mode === 'destination-out') { pixels[at + 3] = below * (1 - alpha) * 255; continue; }
      if (!alpha) continue;
      const result = alpha + below * (1 - alpha), mix = mixed[mode];
      for (let i = 0; i < 3; i++) {
        const own = mix ? value[i] * (1 - below) + mix(value[i], pixels[at + i]) * below : value[i];
        pixels[at + i] = (own * alpha + pixels[at + i] * below * (1 - alpha)) / result;
      }
      pixels[at + 3] = result * 255;
    }
  }
  drawImage({context, width, height}, ...rest) {
    const [sx, sy, sw, sh, dx, dy, dw, dh] = rest.length === 8 ? rest : [0, 0, width, height, rest[0], rest[1], rest[2] ?? width, rest[3] ?? height];
    const inverse = invert(this.matrix), {pixels} = context;
    this.blend((x, y) => {
      const [ux, uy] = applyToPoint(inverse, x, y), column = Math.floor(sx + (ux - dx) / dw * sw), row = Math.floor(sy + (uy - dy) / dh * sh);
      if (column < 0 || row < 0 || column >= width || row >= height || ux < dx || uy < dy || ux >= dx + dw || uy >= dy + dh) return undefined;
      return pixels.slice((row * width + column) * 4, (row * width + column) * 4 + 4);
    });
  }
  createImageData(width, height) { return {width, height, data: new Uint8ClampedArray(width * height * 4)}; }
  getImageData(left, top, width, height) {
    const image = this.createImageData(width, height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) image.data.set(this.pixel(left + x, top + y), (y * width + x) * 4);
    return image;
  }
  putImageData({width, height, data}, left, top) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (left + x < this.canvas.width && top + y < this.canvas.height) this.pixels.set(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4), ((top + y) * this.canvas.width + left + x) * 4);
  }
  pixel(x, y) { const at = (y * this.canvas.width + x) * 4; return x < 0 || y < 0 || x >= this.canvas.width ? [0, 0, 0, 0] : [...this.pixels.slice(at, at + 4)]; }
}
class RasterPath {
  steps = [];
  under(matrix) {
    const canvas = Object.assign(Object.create(RasterCanvas.prototype), {matrix, path: []});
    for (const [name, args] of this.steps) canvas[name](...args);
    return canvas.path;
  }
}
for (const name of ['moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'closePath', 'rect', 'arc', 'ellipse'])
  RasterPath.prototype[name] = function (...args) { this.steps.push([name, args]); };

/** Makes the runtime draw on raster canvases until the test ends. */
export function rasterCanvases(vi, t) {
  class Surface {
    constructor(width, height) {
      const context = new RasterCanvas(width, height), size = {width, height};
      this.context = context; context.canvas = this;
      for (const side of ['width', 'height']) Object.defineProperty(this, side, {get: () => size[side], set: value => { if (size[side] === value) return; size[side] = value; context.reset(); }});
      context.reset();
    }
    getContext() { return this.context; }
  }
  vi.stubGlobal('OffscreenCanvas', Surface);
  vi.stubGlobal('Path2D', RasterPath);
  t.onTestFinished(() => vi.unstubAllGlobals());
}
