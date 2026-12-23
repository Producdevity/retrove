import {vi} from 'vite-plus/test';
import {PdfDocument} from '../../src/runtime/graphics/pdf/file/document.ts';
import {Scene} from '../../src/runtime/graphics/pdf/draw/scene.ts';
import {preparePage} from '../../src/runtime/graphics/pdf/draw/page.ts';
import {rasterCanvases} from './raster-canvas.mjs';

/** Draws the first page of a file at one pixel per unit; `at` reads the color of a unit from the bottom left. */
export async function drawn(t, file, {width = 20, height = 20, decode = async () => undefined} = {}) {
  rasterCanvases(vi, t);
  const document = PdfDocument.open(file);
  const canvas = new OffscreenCanvas(width, height).getContext('2d');
  canvas.setTransform(1, 0, 0, -1, 0, height);
  (await preparePage(new Scene(document, decode, (_look, size) => `${size}px sans-serif`), document.pages[0]))(canvas);
  return {canvas, document, at: (x, y) => canvas.pixel(x, height - 1 - y).join()};
}
