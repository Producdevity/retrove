import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {cgbiPng} from '../glkit-images.mjs';
import {spriteKit, near, F} from './fixture.mjs';

const folder = 'Payload/Test.app/ships.atlasc';
const entry = ({name, rect, offset = '{0, 0}', size, rotated = false, aliases = []}) => `<dict>
<key>name</key><string>${name}</string><key>textureRect</key><string>${rect}</string><key>spriteOffset</key><string>${offset}</string>
<key>spriteSourceSize</key><string>${size}</string><key>textureRotated</key><${rotated}/><key>isFullyOpaque</key><false/>
<key>aliases</key><array>${aliases.map(alias => `<string>${alias}</string>`).join('')}</array></dict>`;
const plist = sheets => new TextEncoder().encode(`<?xml version="1.0"?><plist version="1.0"><dict><key>format</key><string>APPL</string><key>version</key><integer>1</integer><key>images</key><array>${
  sheets.map(([path, entries]) => `<dict><key>path</key><string>${path}</string><key>size</key><string>{20, 10}</string><key>subimages</key><array>${entries.map(entry).join('')}</array></dict>`).join('')}</array></dict></plist>`);
const sheet = cgbiPng(20, 10, new Array(20 * 10 * 4).fill(255));

async function atlas(t, sheets) {
  const files = new Map([[`${folder}/ships.plist`, plist(sheets)], ...sheets.map(([path]) => [`${folder}/${path}`, sheet])]);
  const k = await spriteKit(t, {draw: true, files}), scene = await k.scene(), view = await k.present(scene);
  const ships = await k.send(k.cls('SKTextureAtlas'), 'atlasNamed:', await k.str('ships'));
  const texture = async name => k.send(ships, 'textureNamed:', await k.str(name));
  const draw = async name => {
    await k.send(scene, 'removeAllChildren');
    await k.send(scene, 'addChild:', await k.send(k.cls('SKSpriteNode'), 'spriteNodeWithTexture:', await texture(name)));
    return (await k.draws(view))[0];
  };
  return {k, ships, texture, draw};
}

test('an atlas hands out its images by name', async t => {
  const {k, ships, texture, draw} = await atlas(t, [['ships.1.png', [
    {name: 'a.png', rect: '{{0, 0}, {10, 10}}', size: '{10, 10}', aliases: ['same.png']},
    {name: 'b.png', rect: '{{10, 0}, {10, 5}}', size: '{10, 5}'},
  ]]]);
  assert.deepEqual((await k.texts(await k.send(ships, 'textureNames'))).sort(), ['a.png', 'b.png']);
  near(await k.point(await texture('b'), 'size'), [10, 5]);
  near(await k.rect(await texture('b.png'), 'textureRect'), [0.5, 0.5, 0.5, 0.5]);
  near((await draw('b')).quads[0].uv, [0.5, 0, 1, 0.5]);
  near((await draw('same')).quads[0].uv, [0, 0, 0.5, 1]);
  near(await k.point(await texture('missing'), 'size'), [128, 128]);
  near(await k.point(await k.send(k.cls('SKSpriteNode'), 'spriteNodeWithImageNamed:', await k.str('b')), 'size'), [10, 5], 1e-3);
  await k.raises(k.send(k.cls('SKTextureAtlas'), 'atlasNamed:', await k.str('nothing')), /can not be found/);
});

test('retina entries win and count in points', async t => {
  const {k, texture} = await atlas(t, [['ships.1.png', [{name: 'a.png', rect: '{{0, 0}, {5, 5}}', size: '{5, 5}'}]], ['ships@2x.1.png', [{name: 'a@2x.png', rect: '{{0, 0}, {10, 10}}', size: '{10, 10}'}]]]);
  const a = await texture('a');
  near(await k.point(a, 'size'), [5, 5]);
  near(await k.rect(a, 'textureRect'), [0, 0, 0.5, 1]);
});

test('trimmed images keep their full size and draw only what was kept', async t => {
  const {k, texture, draw} = await atlas(t, [['ships.1.png', [{name: 'a.png', rect: '{{2, 1}, {6, 4}}', offset: '{1, 3}', size: '{10, 10}'}]]]);
  near(await k.point(await texture('a'), 'size'), [10, 10]);
  const [quad] = (await draw('a')).quads;
  near(quad.rect, [-4, 478, 6, 4]);
  near(quad.uv, [0.1, 0.1, 0.4, 0.5]);
});

test('offsets of trimmed images count from the bottom left', async t => {
  const {draw} = await atlas(t, [['ships.1.png', [
    {name: 'a.png', rect: '{{2, 1}, {6, 4}}', offset: '{1, 2}', size: '{10, 10}'},
    {name: 'turned.png', rect: '{{8, 1}, {4, 6}}', offset: '{1, 1}', size: '{10, 10}', rotated: true},
  ]]]);
  near((await draw('a')).quads[0].rect, [-4, 479, 6, 4]);
  near((await draw('turned')).quads[0].rect, [-4, 480, 6, 4]);
});

test('rotated images are turned back', async t => {
  const {k, texture, draw} = await atlas(t, [['ships.1.png', [{name: 'a.png', rect: '{{2, 1}, {4, 8}}', size: '{8, 4}', rotated: true}]]]);
  near(await k.point(await texture('a'), 'size'), [8, 4]);
  const [{corners, rect}] = (await draw('a')).quads;
  near(rect, [-4, 478, 8, 4]);
  const uv = index => corners[index].slice(3);
  near(uv(2), [6 / 20, 1 / 10], 1e-3);
  near(uv(3), [6 / 20, 9 / 10], 1e-3);
  near(uv(0), [2 / 20, 1 / 10], 1e-3);
});

test('part of an atlas texture', async t => {
  const {k, texture} = await atlas(t, [['ships.1.png', [{name: 'b.png', rect: '{{10, 0}, {10, 10}}', size: '{10, 10}'}]]]);
  const part = await k.send(k.cls('SKTexture'), 'textureWithRect:inTexture:', F(0.5), F(0), F(0.5), F(1), await texture('b'));
  near(await k.rect(part, 'textureRect'), [0.75, 0, 0.25, 1]);
});
