import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {spriteKit, near, F} from './fixture.mjs';
import {withFramework} from '../framework.mjs';

const MOVIE = new Map([['Payload/Test.app/intro.mp4', Uint8Array.of(0, 0, 0, 8)]]);
const setup = async t => withFramework(await spriteKit(t, {draw: true, files: MOVIE}), 'SpriteKit video');

test('a video node has the size of its movie and shows its current frame', async t => {
  const k = await setup(t), scene = await k.scene(), view = await k.present(scene);
  const node = await k.send(k.cls('SKVideoNode'), 'videoNodeWithVideoFileNamed:', await k.str('intro.mp4'));
  near(await k.point(node, 'size'), [640, 360]);
  near(await k.point(node, 'anchorPoint'), [0.5, 0.5]);
  await k.send(node, 'setSize:', F(100), F(50));
  await k.send(node, 'setPosition:', F(100), F(100));
  await k.send(scene, 'addChild:', node);
  const [draw] = await k.draws(view);
  near(draw.quads[0].rect, [50, 355, 100, 50]);
  const {video} = draw.image;
  assert.equal(video.paused, true);
  await k.send(node, 'play');
  assert.equal(video.paused, false);
  video.currentTime = 2;
  const [later] = await k.draws(view);
  assert.equal(later.image.frame, 2);
  await k.send(node, 'pause');
  assert.equal(video.paused, true);
});

test('a video node without a file shows nothing', async t => {
  const k = await setup(t), scene = await k.scene(), view = await k.present(scene);
  const node = await k.send(k.cls('SKVideoNode'), 'videoNodeWithVideoFileNamed:', await k.str('lost.mp4'));
  near(await k.point(node, 'size'), [0, 0]);
  await k.send(node, 'play');
  await k.send(scene, 'addChild:', node);
  assert.ok((await k.draws(view)).every(({image}) => !image.video));
  await k.send(node, 'removeFromParent');
});
