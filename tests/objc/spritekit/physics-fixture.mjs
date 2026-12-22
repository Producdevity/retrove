import {F, spriteKit} from './fixture.mjs';

/** A SpriteKit app with helpers for physics. Lengths are in points; 150 of them are one metre. */
export async function physicsKit(t, options = {}) {
  const kit = await spriteKit(t, options);
  const bodies = kit.cls('SKPhysicsBody');
  const body = (selector, ...args) => kit.send(bodies, selector, ...args.map(value => typeof value === 'number' ? F(value) : value.raw));
  const self = {
    ...kit, body,
    box: (width, height = width) => body('bodyWithRectangleOfSize:', width, height),
    circle: radius => body('bodyWithCircleOfRadius:', radius),
    /** Sets properties, given as BOOLs, masks (`raw`) or floats. */
    set: async (object, values) => {
      for (const [name, value] of Object.entries(values)) {
        const words = Array.isArray(value) ? value.map(F) : [typeof value === 'object' ? value.raw : typeof value === 'boolean' ? Number(value) : F(value)];
        await kit.send(object, `set${name[0].toUpperCase()}${name.slice(1)}:`, ...words);
      }
      return object;
    },
    /** A node with a body, whose properties are set too. */
    thing: async (parent, x, y, made, values = {}) => {
      const node = await kit.node(parent, undefined, x, y);
      await self.set(await made, values);
      await kit.send(node, 'setPhysicsBody:', await made);
      return node;
    },
    bodyOf: node => kit.send(node, 'physicsBody'),
    /** A presented scene and its world, without gravity unless it is given. */
    stage: async (gravity = 0, cls = undefined) => {
      const scene = await kit.scene(320, 480, cls), world = await kit.send(scene, 'physicsWorld');
      await self.set(world, {gravity: [0, gravity]});
      const view = await kit.present(scene);
      return {scene, world, view, run: async (count, ms = 1000 / 60) => { for (let index = 0; index < count; index++) await kit.frame(view, ms); }};
    },
    path: async (points, close = false) => {
      const path = await kit.cg('_CGPathCreateMutable');
      for (const [index, [x, y]] of points.entries()) await kit.cg(index ? '_CGPathAddLineToPoint' : '_CGPathMoveToPoint', path, 0, F(x), F(y));
      if (close) await kit.cg('_CGPathCloseSubpath', path);
      return {raw: path};
    },
  };
  return self;
}
export const mask = value => ({raw: value >>> 0});
