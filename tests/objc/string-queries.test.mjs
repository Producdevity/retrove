import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
const BLOCK=0x9000;
const setup=async(t,body=()=>0)=>{
 const holder={};const x=await fixture(t,(address,args)=>address===BLOCK?holder.body(args):undefined);holder.body=args=>body(args,x);
 const block=x.heap.zero(20);x.write(block+12,BLOCK);return {x,block,...guestValues(x)};
};
const NOT_FOUND=0x7fffffff;
test('compare orders by UTF-16 units, honours options and checks ranges',async t=>{
 const {x,str}=await setup(t),a=await str('a'),b=await str('B');
 assert.equal(await x.send(a,'compare:',b),1);assert.equal(await x.send(a,'compare:options:',b,1),-1);
 assert.equal(await x.send(await str('file10'),'compare:options:',await str('file9'),64),1);
 assert.equal(await x.send(await str('file10'),'compare:',await str('file9')),-1);
 assert.equal(await x.send(await str('xabc'),'compare:options:range:',await str('ABC'),1,1,3),0);
 await assert.rejects(async()=>x.send(a,'compare:options:range:',b,0,0,5),/NSRangeException/);
 assert.equal(await x.send(await str('résumé'),'compare:options:',await str('RESUME'),129),0);
 assert.equal(await x.send(await str('abc'),'caseInsensitiveCompare:',await str('ABD')),-1);
 assert.equal(await x.send(await str('Item 2'),'localizedStandardCompare:',await str('item 10')),-1);
});
test('common prefix, range search and substrings follow Foundation',async t=>{
 const {x,str,text,range}=await setup(t);
 assert.equal(await text(await x.send(await str('abcd'),'commonPrefixWithString:options:',await str('ABXY'),1)),'ab');
 assert.equal(await text(await x.send(await str('abcd'),'commonPrefixWithString:options:',await str('ABXY'),0)),'');
 const hay=await str('One two ONE two');
 assert.deepEqual(await range(hay,'rangeOfString:options:',await str('one'),1),[0,3]);
 assert.deepEqual(await range(hay,'rangeOfString:options:',await str('one'),5),[8,3]);
 assert.deepEqual(await range(hay,'rangeOfString:options:range:',await str('two'),0,5,10),[12,3]);
 assert.deepEqual(await range(hay,'rangeOfString:',await str('xyz')),[NOT_FOUND,0]);
 assert.deepEqual(await range(hay,'rangeOfString:options:',await str('two'),12),[12,3]);
 await assert.rejects(async()=>x.send(hay,'substringFromIndex:',99),/NSRangeException/);
 await assert.rejects(async()=>x.send(hay,'substringToIndex:',99),/NSRangeException/);
 await assert.rejects(async()=>x.send(hay,'substringWithRange:',10,9),/NSRangeException/);
 assert.equal(await text(await x.send(hay,'substringWithRange:',4,3)),'two');
});
test('lines, paragraphs and composed sequences report their ranges',async t=>{
 const {x,str,text,range}=await setup(t),value=await str('ab\r\ncd\nef');
 assert.deepEqual(await range(value,'lineRangeForRange:',1,0),[0,4]);assert.deepEqual(await range(value,'lineRangeForRange:',5,0),[4,3]);
 assert.deepEqual(await range(value,'paragraphRangeForRange:',7,1),[7,2]);
 const out=x.heap.zero(12);await x.send(value,'getLineStart:end:contentsEnd:forRange:',out,out+4,out+8,1,0);assert.deepEqual([x.read(out),x.read(out+4),x.read(out+8)],[0,4,2]);
 const emoji=await str('a\u{1F468}‍\u{1F469}bé');
 assert.deepEqual(await range(emoji,'rangeOfComposedCharacterSequenceAtIndex:',2),[1,5]);
 assert.deepEqual(await range(emoji,'rangeOfComposedCharacterSequenceAtIndex:',7),[7,2]);
 await assert.rejects(async()=>range(emoji,'rangeOfComposedCharacterSequenceAtIndex:',99),/NSRangeException/);
 assert.equal(await text(await x.send(await str('hello wORLD it\'s'),'capitalizedString')),"Hello World It's");
});
test('enumerating lines and substrings calls the block with ranges and honours stop',async t=>{
 const seen=[];const {x,block,str}=await setup(t,async([,sub,loc,len,,,stop],x)=>{seen.push([sub?await x.send(sub,'UTF8String').then(p=>p):0,loc,len]);return 0;});
 const value=await str('one\ntwo\r\nthree');
 await x.send(value,'enumerateLinesUsingBlock:',block);assert.equal(seen.length,3);
 seen.length=0;await x.send(value,'enumerateSubstringsInRange:options:usingBlock:',0,14,3|512,block);assert.equal(seen.length,3);
 assert.deepEqual(seen.map(s=>s.slice(1)),[[0,3],[4,3],[9,5]]);
 seen.length=0;await x.send(value,'enumerateSubstringsInRange:options:usingBlock:',0,14,3|256|512,block);assert.deepEqual(seen.map(s=>s[1]),[9,4,0]);
});
test('byte conversions report sizes, lossy fallbacks and remaining ranges',async t=>{
 const {x,str}=await setup(t),value=await str('héllo'),out=x.heap.zero(16),used=x.heap.zero(4),rest=x.heap.zero(8);
 assert.equal(await x.send(value,'canBeConvertedToEncoding:',1),0);assert.equal(await x.send(value,'canBeConvertedToEncoding:',4),1);
 assert.equal(await x.send(value,'maximumLengthOfBytesUsingEncoding:',4),15);assert.equal(await x.send(value,'smallestEncoding'),10);assert.equal(await x.send(await str('abc'),'smallestEncoding'),1);
 assert.equal(await x.send(value,'getBytes:maxLength:usedLength:encoding:options:range:remainingRange:',out,3,used,4,0,0,5,rest),0);
 assert.equal(x.read(used),3);assert.deepEqual([x.read(rest),x.read(rest+4)],[2,3]);
 assert.equal(await x.send(value,'getBytes:maxLength:usedLength:encoding:options:range:remainingRange:',out,16,used,1,1,0,5,0),1);assert.deepEqual([...x.cpu.read(out,5)],[104,63,108,108,111]);
 assert.equal(await x.send(value,'getBytes:maxLength:usedLength:encoding:options:range:remainingRange:',out,16,used,1,0,0,5,0),0);
});
test('string path, format and encoding helpers',async t=>{
 const x=await fixture(t),NS=x.cls('NSString'),str=v=>x.send(NS,'stringWithUTF8String:',x.heap.string(v)),text=async p=>(await import('./guest-values.mjs')).guestValues(x).text(p);
 assert.equal(await text(await x.send(await str('~/Documents'),'stringByExpandingTildeInPath')),'/Documents');
 assert.equal(await text(await x.send(await str('/a/./b/../c'),'stringByResolvingSymlinksInPath')),'/a/c');
 assert.equal(await text(await x.send(await str('Éa'),'stringByFoldingWithOptions:locale:',3,0)),'ea');
 assert.equal(await text(await x.send(NS,'localizedNameOfStringEncoding:',4)),'Unicode (UTF-8)');
 const list=await x.send(NS,'availableStringEncodings');assert.equal(x.read(list),1);
 const paths=await x.send(await str('/tmp'),'stringsByAppendingPaths:',await x.send(x.cls('NSArray'),'arrayWithObject:',await str('a.png')));
 assert.equal(await text(await x.send(paths,'objectAtIndex:',0)),'/tmp/a.png');
});
