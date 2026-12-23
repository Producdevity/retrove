import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {coreTextFixture,double,float} from './core-text-fixture.mjs';

const Font='NSFont',Style='NSParagraphStyle';
const line=async(x,text,attributes)=>x.call('CTLineCreateWithAttributedString',await x.attributed(text,attributes));
const style=(x,...settings)=>x.call('CTParagraphStyleCreate',x.at(settings.flatMap(([specifier,value])=>{
 const byte=specifier===0||specifier===6,p=x.at([byte?value:x.F(value)[0]]);return [specifier,byte?1:4,p];
})),settings.length);

test('a line gives its runs with their attributes, glyphs, positions and string ranges',async t=>{
 const x=await coreTextFixture(t),small=await x.makeFont('Helvetica',10),large=await x.makeFont('Helvetica-Bold',20);
 const item=await line(x,'abcDE',[[Font,small,0,3],[Font,large,3,2]]);
 const runs=x.call('CTLineGetGlyphRuns',item);
 assert.equal(await x.send(runs,'count'),2);assert.equal(x.call('CTLineGetGlyphRuns',item),runs);
 assert.equal(x.call('CTLineGetGlyphCount',item),5);
 const second=await x.send(runs,'objectAtIndex:',1),out=x.at();
 assert.equal(x.call('CFGetTypeID',second),x.call('CTRunGetTypeID'));
 assert.equal(await x.send(x.call('CTRunGetAttributes',second),'objectForKey:',await x.str(Font)),large);
 assert.equal(x.call('CTRunGetGlyphCount',second),2);
 x.call('CTRunGetStringRange',out,second);assert.deepEqual(x.ints(out,2),[3,2]);
 x.call('CTRunGetPositions',second,0,0,out);assert.deepEqual(x.floats(out,4),[15,0,25,0]);
 x.call('CTRunGetAdvances',second,1,1,out);assert.deepEqual(x.floats(out,2),[10,0]);
 x.call('CTRunGetStringIndices',second,0,2,out);assert.deepEqual(x.ints(out,2),[3,4]);
 const glyphs=x.at(),wanted=x.at();x.call('CTRunGetGlyphs',second,0,0,glyphs);
 assert.equal(x.call('CTFontGetGlyphsForCharacters',large,x.units('DE'),wanted,2),1);
 assert.deepEqual(x.shorts(glyphs,2),x.shorts(wanted,2));
 const ascent=x.at();assert.equal(double(x.call('CTRunGetTypographicBounds',second,0,0,ascent,0,0)),20);
 assert.equal(float(x.read(ascent)),float(x.call('CTFontGetAscent',large)));
 assert.equal(double(x.call('CTRunGetTypographicBounds',second,1,0,0,0,0)),10);
 assert.equal(x.call('CTRunGetStatus',second),0);assert.equal(x.call('CTRunGetGlyphsPtr',second),0);
});

test('runs outlive their line and give the attributes back when they go',async t=>{
 const x=await coreTextFixture(t),font=await x.makeFont('Helvetica',10);
 const string=await x.attributed('ab',[[Font,font]]),item=await x.call('CTLineCreateWithAttributedString',string);
 const run=await x.send(x.call('CTLineGetGlyphRuns',item),'objectAtIndex:',0);
 const attributes=x.call('CTRunGetAttributes',run);
 const refs=await x.send(attributes,'retainCount');
 x.call('CFRetain',run);await x.call('CFRelease',item);await x.send(string,'release');
 assert.equal(await x.send(attributes,'retainCount'),refs);
 assert.equal(await x.send(attributes,'count'),1);assert.equal(x.call('CTRunGetGlyphCount',run),2);
 await x.call('CFRelease',run);assert.equal(await x.send(attributes,'retainCount'),refs-1);
});

test('carets map between string indices and offsets, halves deciding the nearer side',async t=>{
 const x=await coreTextFixture(t),item=await line(x,'a\u{1F600}bc',[[Font,await x.makeFont('Helvetica',20)]]);
 const offset=index=>float(x.call('CTLineGetOffsetForStringIndex',item,index,0));
 assert.deepEqual([0,1,2,3,4,5,9].map(offset),[0,10,10,20,30,40,40]);
 const secondary=x.at();x.call('CTLineGetOffsetForStringIndex',item,3,secondary);assert.equal(float(x.read(secondary)),20);
 const index=at=>x.call('CTLineGetStringIndexForPosition',item,x.F(at),x.F(0));
 assert.deepEqual([-5,4,6,14,16,39,99].map(index),[0,0,1,1,3,5,5]);
 assert.equal(x.call('CTLineGetStringIndexForPosition',0,x.F(1),x.F(0)),-1);
 assert.equal(double(x.call('CTLineGetPenOffsetForFlush',item,x.F(0.5),x.D(100))),30);
 assert.equal(double(x.call('CTLineGetPenOffsetForFlush',item,x.F(1),x.D(100))),60);
 assert.equal(double(x.call('CTLineGetPenOffsetForFlush',item,x.F(1),x.D(10))),0);
});

test('truncated lines keep the asked end around the token and fail when only the token is too wide',async t=>{
 const x=await coreTextFixture(t),font=await x.makeFont('Helvetica',20),item=await line(x,'abcdefgh',[[Font,font]]),token=await line(x,'…',[[Font,font]]);
 const cut=(width,kind,mark=token)=>x.call('CTLineCreateTruncatedLine',item,x.D(width),kind,mark);
 const shown=async pointer=>{x.drawn.length=0;await x.call('CTLineDraw',pointer,context);return x.drawn.filter(([text])=>text!=='at'&&text!=='matrix').map(([text])=>text).join('');};
 const context=await x.context();
 assert.equal(await shown(cut(45,1)),'abc…');assert.equal(await shown(cut(45,0)),'…fgh');
 assert.equal(await shown(cut(50,2)),'ab…gh');assert.equal(await shown(cut(45,1,0)),'abcd');
 assert.equal(await shown(cut(80,1)),'abcdefgh');assert.equal(cut(5,1),0);
 const range=x.at();x.call('CTLineGetStringRange',range,cut(45,1));assert.deepEqual(x.ints(range,2),[0,8]);
});

test('justified lines widen inner spaces by the factor',async t=>{
 const x=await coreTextFixture(t),item=await line(x,'ab cd ef ',[[Font,await x.makeFont('Helvetica',20)]]);
 const justified=(factor,width)=>x.call('CTLineCreateJustifiedLine',item,x.F(factor),x.D(width));
 const offset=(pointer,index)=>float(x.call('CTLineGetOffsetForStringIndex',pointer,index,0));
 assert.equal(offset(justified(1,100),3),40);assert.equal(offset(justified(1,100),8),100);
 assert.equal(offset(justified(0.5,100),3),35);assert.equal(offset(justified(1,50),3),30);
});

test('image bounds cover the ink from the text position of the context',async t=>{
 const x=await coreTextFixture(t),item=await line(x,' ab',[[Font,await x.makeFont('Helvetica',20)]]),context=await x.context(),out=x.at();
 x.call('CTLineGetImageBounds',out,item,0);assert.deepEqual(x.floats(out,4),[0,0,30,14]);
 x.call('CGContextSetTextPosition',context,x.F(5),x.F(7));
 x.call('CTLineGetImageBounds',out,item,context);assert.deepEqual(x.floats(out,4),[5,7,30,14]);
 const run=await x.send(x.call('CTLineGetGlyphRuns',item),'objectAtIndex:',0);
 x.call('CTRunGetImageBounds',out,run,context,1,1);assert.deepEqual(x.floats(out,4),[15,7,10,14]);
 x.drawn.length=0;await x.call('CTRunDraw',run,context,1,0);
 assert.deepEqual(x.drawn.map(([a,b,c])=>[a,b,c]),[['at',15,7],['matrix',1,0],['ab',0,0]]);
});

test('a typesetter breaks at words, at characters and at paragraph ends',async t=>{
 const x=await coreTextFixture(t),string=await x.attributed('hello big\nworld',[[Font,await x.makeFont('Helvetica',20)]]);
 const setter=await x.call('CTTypesetterCreateWithAttributedString',string);
 assert.equal(x.call('CTTypesetterSuggestLineBreak',setter,0,x.D(75)),6);
 assert.equal(x.call('CTTypesetterSuggestClusterBreak',setter,0,x.D(75)),7);
 assert.equal(x.call('CTTypesetterSuggestLineBreak',setter,6,x.D(500)),4);
 assert.equal(x.call('CTTypesetterSuggestLineBreak',setter,10,x.D(500)),5);
 assert.equal(x.call('CTTypesetterSuggestLineBreak',setter,15,x.D(500)),0);
 const item=x.call('CTTypesetterCreateLine',setter,6,3),range=x.at();
 x.call('CTLineGetStringRange',range,item);assert.deepEqual(x.ints(range,2),[6,3]);
 assert.equal(float(x.call('CTLineGetOffsetForStringIndex',item,8,0)),20);
 x.call('CTLineGetStringRange',range,x.call('CTTypesetterCreateLine',setter,10,0));assert.deepEqual(x.ints(range,2),[10,5]);
 const frames=await x.call('CTFramesetterCreateWithAttributedString',string);
 const own=x.call('CTFramesetterGetTypesetter',frames);assert.equal(x.call('CTFramesetterGetTypesetter',frames),own);
 assert.equal(x.call('CTTypesetterSuggestLineBreak',own,0,x.D(75)),6);
});

test('paragraph styles store what is set and answer defaults for the rest',async t=>{
 const x=await coreTextFixture(t),made=style(x,[0,2],[6,4],[1,12],[10,3]),out=x.at();
 const read=(specifier,size=4)=>x.call('CTParagraphStyleGetValueForSpecifier',made,specifier,size,out);
 assert.equal(read(0,1),1);assert.equal(x.cpu.read(out,1)[0],2);
 assert.equal(read(6,1),1);assert.equal(x.cpu.read(out,1)[0],4);
 assert.equal(read(1),1);assert.equal(float(x.read(out)),12);
 assert.equal(read(11),1);assert.equal(float(x.read(out)),0);
 assert.equal(read(13,1),1);assert.equal(x.cpu.read(out,1)[0],255);
 assert.equal(read(1,2),0);assert.equal(read(99),0);
 const none=x.call('CTParagraphStyleCreate',0,0);
 assert.equal(x.call('CTParagraphStyleGetValueForSpecifier',none,0,1,out),1);assert.equal(x.cpu.read(out,1)[0],4);
 assert.ok(x.call('CTParagraphStyleCreateCopy',made));
});

test('frames align, indent, space and cut lines as their paragraph style asks',async t=>{
 const x=await coreTextFixture(t),font=await x.makeFont('Helvetica',20);
 const frame=async(text,...settings)=>{
  const setter=await x.call('CTFramesetterCreateWithAttributedString',await x.attributed(text,[[Font,font],[Style,style(x,...settings)]]));
  const path=x.call('CGPathCreateMutable');x.call('CGPathAddRect',path,0,x.F(0),x.F(0),x.F(100),x.F(200));
  const made=x.call('CTFramesetterCreateFrame',setter,0,0,path,0),origins=x.at();
  const count=await x.send(x.call('CTFrameGetLines',made),'count');
  x.call('CTFrameGetLineOrigins',made,0,0,origins);
  const points=x.floats(origins,count*2),lines=[];for(let i=0;i<count;i++)lines.push(points.slice(i*2,i*2+2));
  return {made,lines};
 };
 const plain=(await frame('hello big')).lines,[[,first]]=plain,height=(await frame('hello big world')).lines;
 const step=height[0][1]-height[1][1];
 assert.deepEqual((await frame('hello big',[0,2])).lines,[[5,first]]);
 assert.deepEqual((await frame('hello big',[0,1])).lines,[[10,first]]);
 assert.deepEqual((await frame('hello big hello',[1,10],[2,20])).lines,[[10,first],[20,first-step]]);
 assert.deepEqual((await frame('hello big hello',[10,7])).lines,[[0,first],[0,first-step-7]]);
 assert.deepEqual((await frame('a\nb',[11,5],[12,4])).lines,[[0,first],[0,first-step-9]]);
 assert.deepEqual((await frame('a\nb',[7,2])).lines,[[0,first-step],[0,first-step*3]]);
 assert.deepEqual((await frame('a\nb',[8,10])).lines.map(([,y],i,all)=>i?all[0][1]-y:0),[0,10]);
 assert.deepEqual((await frame('a\nb',[9,60])).lines.map(([,y],i,all)=>i?all[0][1]-y:0),[0,60]);
 assert.equal((await frame('hello big',[3,-50])).lines.length,2);
 const {made,lines}=await frame('hello wide world',[6,4]);assert.equal(lines.length,1);
 x.drawn.length=0;await x.call('CTFrameDraw',made,await x.context());
 assert.equal(x.drawn.filter(([a])=>a!=='at'&&a!=='matrix').map(([a])=>a).join(''),'hello wid…');
});
