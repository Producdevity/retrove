import {test,vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {coreTextFixture,double,float} from './core-text-fixture.mjs';
import {fontFile} from './font-file.mjs';

const PATH='/var/mobile/Documents/guest.ttf',DECLARED='Payload/Test.app/Fonts/own.ttf';
const url=async(x,path=PATH)=>x.send(x.cls('NSURL'),'fileURLWithPath:isDirectory:',await x.str(path),0);
const tag=name=>[...name].reduce((sum,c)=>sum*256+c.charCodeAt(0),0);
const provider=async(x,bytes)=>{const p=x.heap.zero(bytes.length);x.cpu.write(p,bytes);return x.call('CGDataProviderCreateWithData',0,p,bytes.length,0);};
const graphicsFont=async(x,bytes=fontFile())=>x.call('CGFontCreateWithDataProvider',await provider(x,bytes));

test('a font registered from a file is found by UIFont, CGFont and CTFont until it is unregistered',async t=>{
 const x=await coreTextFixture(t,{files:new Map([[PATH,fontFile()]])}),error=x.at(),name=await x.str('Guest-Regular');
 const named=()=>x.send(x.cls('UIFont'),'fontWithName:size:',name,...x.F(10));
 assert.equal(await named(),0);assert.equal(await x.call('CGFontCreateWithFontName',name),0);
 assert.equal(await x.call('CTFontManagerRegisterFontsForURL',await url(x),1,error),1);assert.equal(x.read(error),0);
 const font=await named();assert.equal(await x.text(await x.send(font,'fontName')),'Guest-Regular');
 assert.equal(await x.text(await x.send(font,'familyName')),'Guest');
 assert.ok((await x.texts(await x.send(x.cls('UIFont'),'familyNames'))).includes('Guest'));
 assert.deepEqual(await x.texts(await x.send(x.cls('UIFont'),'fontNamesForFamilyName:',await x.str('Guest'))),['Guest-Regular']);
 assert.equal(await x.text(x.call('CGFontCopyFullName',await x.call('CGFontCreateWithFontName',name))),'Guest Regular');
 const text=await x.makeFont('Guest Regular',20);
 assert.equal(float(x.call('CTFontGetAscent',text)),16);assert.equal(float(x.call('CTFontGetLeading',text)),2);
 assert.equal(await x.call('CTFontManagerRegisterFontsForURL',await url(x),1,error),0);
 assert.equal(await x.send(x.read(error),'code'),105);
 assert.equal(await x.text(await x.send(x.read(error),'domain')),'com.apple.CoreText.CTFontManagerErrorDomain');
 const urls=await x.send(await x.send(x.read(error),'userInfo'),'objectForKey:',await x.str('CTFontManagerErrorFontURLs'));
 assert.equal(await x.text(await x.send(await x.send(urls,'objectAtIndex:',0),'path')),PATH);
 assert.equal(await x.call('CTFontManagerUnregisterFontsForURL',await url(x),1,0),1);
 assert.equal(await named(),0);assert.equal(await x.call('CTFontManagerUnregisterFontsForURL',await url(x),1,error),0);
 assert.equal(await x.send(x.read(error),'code'),201);
});

test('registering reports missing files and files that are not fonts',async t=>{
 const x=await coreTextFixture(t,{files:new Map([['/bad',new Uint8Array(40)]])}),error=x.at();
 const code=async path=>{assert.equal(await x.call('CTFontManagerRegisterFontsForURL',await url(x,path),1,error),0);return x.send(x.read(error),'code');};
 assert.equal(await code('/none'),101);assert.equal(await code('/bad'),103);
 assert.equal(await x.call('CTFontManagerRegisterFontsForURL',await url(x,'/none'),1,0),0);
});

test('graphics fonts register by themselves and system fonts refuse to go',async t=>{
 const x=await coreTextFixture(t),error=x.at(),font=await graphicsFont(x);
 assert.equal(await x.call('CGFontCreateWithFontName',await x.str('Guest-Regular')),0);
 assert.equal(await x.call('CTFontManagerRegisterGraphicsFont',font,error),1);
 assert.ok(await x.call('CGFontCreateWithFontName',await x.str('Guest-Regular')));
 assert.equal(await x.call('CTFontManagerRegisterGraphicsFont',font,error),0);assert.equal(await x.send(x.read(error),'code'),105);
 assert.equal(await x.call('CTFontManagerUnregisterGraphicsFont',font,0),1);
 assert.equal(await x.call('CTFontManagerUnregisterGraphicsFont',font,error),0);assert.equal(await x.send(x.read(error),'code'),201);
 const system=await x.call('CGFontCreateWithFontName',await x.str('Helvetica'));
 assert.equal(await x.call('CTFontManagerUnregisterGraphicsFont',system,error),0);assert.equal(await x.send(x.read(error),'code'),203);
});

test('fonts the Info.plist declares serve every framework and missing ones are passed over',async t=>{
 const x=await coreTextFixture(t,{files:new Map([[DECLARED,fontFile({family:'Own'})]]),info:{UIAppFonts:['Fonts/none.ttf','Fonts/own.ttf',7]}});
 const font=await x.makeFont('Own-Regular',10);
 assert.equal(await x.text(x.call('CTFontCopyFamilyName',font)),'Own');
 assert.equal(await x.text(x.call('CTFontCopyDisplayName',font)),'Own Regular');
 assert.ok(await x.send(x.cls('UIFont'),'fontWithName:size:',await x.str('Own Regular'),...x.F(10)));
});

test('a CGFont copies its tables and measures its glyphs from the file',async t=>{
 const x=await coreTextFixture(t),bytes=fontFile(),font=await graphicsFont(x,bytes),out=x.at(),glyphs=x.at([1|2<<16]);
 const head=x.call('CGFontCopyTableForTag',font,tag('head'));
 assert.equal(x.call('CFDataGetLength',head),54);
 const copied=x.cpu.read(x.call('CFDataGetBytePtr',head),54);assert.equal(copied[18]*256+copied[19],1000);
 assert.equal(x.call('CGFontCopyTableForTag',font,tag('kern')),0);assert.equal(x.call('CGFontCopyTableForTag',0,tag('head')),0);
 assert.equal(x.call('CGFontGetGlyphAdvances',font,glyphs,2,out),1);assert.deepEqual(x.ints(out,2),[700,700]);
 const system=await x.call('CGFontCreateWithFontName',await x.str('Helvetica'));
 assert.equal(x.call('CGFontGetUnitsPerEm',system),2048);assert.equal(x.call('CGFontGetAscent',system),1577);
 assert.throws(()=>x.call('CGFontCopyTableForTag',system,tag('name')),/needs the font file of Helvetica/);
});

test('CTFont looks up, measures and boxes the glyphs of a graphics font',async t=>{
 const x=await coreTextFixture(t),font=x.call('CTFontCreateWithGraphicsFont',await graphicsFont(x),x.F(10),0,0),glyphs=x.at(),out=x.at();
 assert.equal(x.call('CTFontGetGlyphsForCharacters',font,x.units('AZa'),glyphs,3),0);assert.deepEqual(x.shorts(glyphs,3),[1,26,0]);
 assert.equal(x.call('CTFontGetGlyphsForCharacters',font,x.units('AZ'),glyphs,2),1);
 assert.equal(double(x.call('CTFontGetAdvancesForGlyphs',font,0,glyphs,out,2)),14);assert.deepEqual(x.floats(out,4),[7,0,7,0]);
 const union=x.at();x.call('CTFontGetBoundingRectsForGlyphs',union,font,0,glyphs,out,2);
 assert.deepEqual(x.floats(out,4),[0.5,0,6,7]);assert.deepEqual(x.floats(union,4),[0.5,0,6,7]);
 const copy=x.call('CTFontCreateCopyWithAttributes',font,x.F(0),0,0);assert.equal(float(x.call('CTFontGetSize',copy)),10);
 assert.equal(float(x.call('CTFontGetSize',x.call('CTFontCreateCopyWithAttributes',font,x.F(30),0,0))),30);
 assert.equal(await x.text(x.call('CGFontCopyPostScriptName',x.call('CTFontCopyGraphicsFont',font,0))),'Guest-Regular');
 assert.throws(()=>x.call('CTFontCreateCopyWithAttributes',font,x.F(0),x.at([x.F(2),0,0,x.F(1),0,0].flat()),0),/transformation matrix/);
 x.call('CTFontGetMatrix',out,font);assert.deepEqual(x.floats(out,6),[1,0,0,1,0,0]);
});

test('system fonts find the face of their family with the asked traits',async t=>{
 const x=await coreTextFixture(t),font=await x.makeFont('Helvetica',10);
 const name=async pointer=>pointer?x.text(x.call('CTFontCopyPostScriptName',pointer)):0;
 assert.equal(await name(x.call('CTFontCreateCopyWithSymbolicTraits',font,x.F(0),0,2,2)),'Helvetica-Bold');
 assert.equal(await name(x.call('CTFontCreateCopyWithSymbolicTraits',font,x.F(0),0,3,3)),'Helvetica-BoldOblique');
 assert.equal(await name(x.call('CTFontCreateCopyWithSymbolicTraits',font,x.F(0),0,2,1)),'Helvetica');
 assert.equal(await name(x.call('CTFontCreateCopyWithFamily',font,x.F(0),0,await x.str('Courier'))),'Courier');
 assert.equal(await name(x.call('CTFontCreateCopyWithFamily',font,x.F(0),0,await x.str('Nothing'))),0);
 assert.equal(x.call('CTFontGetGlyphsForCharacters',font,x.units('A\u4e00'),x.at(),2),0);
});

test('contexts draw glyphs at positions, with advances and from the text position',async t=>{
 const x=await coreTextFixture(t),context=await x.context(),glyphs=x.at([1|2<<16]),pairs=x.at([...x.F(3),...x.F(4),...x.F(5),...x.F(6)]);
 x.call('CGContextSetFont',context,await graphicsFont(x));x.call('CGContextSetFontSize',context,x.F(20));x.call('CGContextSetTextPosition',context,x.F(1),x.F(2));
 const drawn=async(name,...args)=>{x.drawn.length=0;await x.call(name,context,...args);return x.drawn.filter(([a])=>a!=='matrix').map(entry=>entry.slice(0,3));};
 const position=()=>{const at=x.at();x.call('CGContextGetTextPosition',at,context);return x.floats(at,2);};
 assert.deepEqual(await drawn('CGContextShowGlyphsAtPositions',glyphs,pairs,2),[['at',1,2],['A',3,-4],['B',5,-6]]);assert.deepEqual(position(),[1,2]);
 assert.deepEqual(await drawn('CGContextShowGlyphsWithAdvances',glyphs,pairs,2),[['at',1,2],['A',0,0],['at',4,6],['B',0,0]]);assert.deepEqual(position(),[9,12]);
 assert.deepEqual(await drawn('CGContextShowGlyphs',glyphs,2),[['at',9,12],['AB',0,0]]);assert.deepEqual(position(),[29,12]);
 x.drawn.length=0;await x.call('CTFontDrawGlyphs',await x.makeFont('Helvetica',10),x.at([65]),pairs,1,context);
 assert.deepEqual(x.drawn.filter(([a])=>a!=='matrix').map(entry=>entry.slice(0,3)),[['at',29,12],['A',3,-4]]);
});

const FACES=[['Bold',{style:'Bold',bold:true,advance:800}],['Regular',{}],['Italic',{style:'Italic',italic:true,advance:600}]];
test('the faces of one family register side by side and are found by the name that is meant',async t=>{
 const files=new Map(FACES.map(([name,options])=>[`/${name}.ttf`,fontFile(options)])),x=await coreTextFixture(t,{files}),error=x.at();
 const register=async name=>x.call('CTFontManagerRegisterFontsForURL',await url(x,`/${name}.ttf`),1,error);
 const found=async name=>x.text(await x.send(await x.send(x.cls('UIFont'),'fontWithName:size:',await x.str(name),...x.F(10)),'fontName'));
 for(const [name] of FACES)assert.equal(await register(name),1);
 for(const [name] of FACES){assert.equal(await found(`Guest-${name}`),`Guest-${name}`);assert.equal(await found(`guest ${name}`),`Guest-${name}`);}
 assert.equal(await found('Guest'),'Guest-Regular');
 assert.deepEqual((await x.texts(await x.send(x.cls('UIFont'),'fontNamesForFamilyName:',await x.str('Guest')))).sort(),['Guest-Bold','Guest-Italic','Guest-Regular']);
 assert.equal(await register('Bold'),0);assert.equal(await x.send(x.read(error),'code'),105);
 assert.equal(await x.call('CTFontManagerRegisterGraphicsFont',await graphicsFont(x),error),0);
 assert.equal(await x.call('CTFontManagerRegisterGraphicsFont',await graphicsFont(x,fontFile({style:'Light'})),error),1);
});

test('a PostScript name wins over the same text as the full or family name of another font',async t=>{
 const files=new Map([['/family.ttf',fontFile({family:'Alpha-Regular',style:'Regular'})],['/exact.ttf',fontFile({family:'Alpha'})]]),x=await coreTextFixture(t,{files});
 for(const path of files.keys())assert.equal(await x.call('CTFontManagerRegisterFontsForURL',await url(x,path),1,0),1);
 assert.equal(await x.text(x.call('CTFontCopyPostScriptName',await x.makeFont('Alpha-Regular',10))),'Alpha-Regular');
});

test('fonts without readable names or metrics still draw their glyphs',async t=>{
 const x=await coreTextFixture(t),context=await x.context(),glyphs=x.at([1|2<<16]),out=x.at();
 const drawn=async font=>{x.drawn.length=0;x.call('CGContextSetFont',context,font);x.call('CGContextSetFontSize',context,x.F(20));await x.call('CGContextShowGlyphsAtPoint',context,x.F(1),x.F(2),glyphs,2);return x.drawn.filter(([a])=>a!=='matrix').map(([a])=>a);};
 const unnamed=await graphicsFont(x,fontFile({damage:{name:bytes=>bytes.fill(0xff,16)}}));
 assert.ok(unnamed);assert.deepEqual(await drawn(unnamed),['at','AB']);assert.equal(x.call('CGFontGetAscent',unnamed),800);
 assert.equal(await x.call('CTFontManagerRegisterGraphicsFont',unnamed,0),1);
 for(const without of ['head','hhea','maxp']){
  const font=await graphicsFont(x,fontFile({without}));
  assert.ok(font,without);assert.deepEqual(await drawn(font),['at','AB']);assert.equal(x.call('CGFontGetUnitsPerEm',font),0);
  const text=x.call('CTFontCreateWithGraphicsFont',font,x.F(10),0,0);
  assert.equal(double(x.call('CTFontGetAdvancesForGlyphs',text,0,glyphs,out,2)),10);
 }
 assert.equal(await graphicsFont(x,fontFile({without:'cmap'}))>0,true);
 assert.equal(await graphicsFont(x,new Uint8Array(40)),0);
});

test('a font the browser refuses is no font',async t=>{
 const x=await coreTextFixture(t,{files:new Map([[PATH,fontFile()]])}),error=x.at();
 vi.stubGlobal('FontFace',class { load() { return Promise.reject(new DOMException('refused','SyntaxError')); } });
 assert.equal(await graphicsFont(x),0);
 assert.equal(await x.call('CTFontManagerRegisterFontsForURL',await url(x),1,error),0);assert.equal(await x.send(x.read(error),'code'),103);
});
