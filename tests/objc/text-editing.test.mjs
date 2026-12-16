import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
const setup=async t=>{const x=await fixture(t);return {x,...guestValues(x)};};
test('strings trim, split, pad and standardize paths',async t=>{
 const {x,str,text,bytes,range}=await setup(t),sets=x.cls('NSCharacterSet');
 const white=await x.send(sets,'whitespaceAndNewlineCharacterSet');
 assert.equal(await text(await x.send(await str(' \n a b\t'),'stringByTrimmingCharactersInSet:',white)),'a b');
 assert.equal(await text(await x.send(await str(' \n'),'stringByTrimmingCharactersInSet:',white)),'');
 const parts=await x.send(await str('a,b;;c'),'componentsSeparatedByCharactersInSet:',await x.send(sets,'characterSetWithCharactersInString:',await str(',;')));
 assert.equal(await x.send(parts,'count'),4);assert.equal(await text(await x.send(parts,'objectAtIndex:',2)),'');
 const pad=(s,n,p,i)=>str(s).then(async v=>text(await x.send(v,'stringByPaddingToLength:withString:startingAtIndex:',n,await str(p),i)));
 assert.equal(await pad('abc',9,'.',0),'abc......');assert.equal(await pad('abc',2,'.',0),'ab');assert.equal(await pad('abc',9,'. ',1),'abc . . .');
 assert.equal(await text(await x.send(await str('/a//b/../c/./d/'),'stringByStandardizingPath')),'/a/c/d');
});
test('scanners read decimals and character sets classify controls and letters',async t=>{
 const {x,str,text,bytes,range}=await setup(t),scanner=await x.send(x.cls('NSScanner'),'scannerWithString:',await str(' -1.5e1 .25 7')),out=x.heap.zero(8);
 const view=()=>new DataView(bytes(out,8).slice().buffer);
 assert.equal(await x.send(scanner,'scanFloat:',out),1);assert.equal(view().getFloat32(0,true),-15);
 assert.equal(await x.send(scanner,'scanDouble:',out),1);assert.equal(view().getFloat64(0,true),0.25);
 assert.equal(await x.send(scanner,'scanInteger:',out),1);assert.equal(x.read(out),7);assert.equal(await x.send(scanner,'scanFloat:',out),0);
 const control=await x.send(x.cls('NSCharacterSet'),'controlCharacterSet'),alnum=await x.send(x.cls('NSCharacterSet'),'alphanumericCharacterSet');
 assert.deepEqual([await x.send(control,'characterIsMember:',7),await x.send(control,'characterIsMember:',65),await x.send(alnum,'characterIsMember:',65),await x.send(alnum,'characterIsMember:',45)],[1,0,1,0]);
});
test('regular expressions report capture ranges and replace with templates',async t=>{
 const {x,str,text,bytes,range}=await setup(t),error=x.heap.zero(4),source=await str('x=1, yy=22');
 const regex=await x.send(x.cls('NSRegularExpression'),'regularExpressionWithPattern:options:error:',await str('(\\w+)=(\\d+)(z)?'),0,error);
 assert.ok(regex);assert.equal(await x.send(regex,'numberOfCaptureGroups'),3);
 const matches=await x.send(regex,'matchesInString:options:range:',source,0,0,10);assert.equal(await x.send(matches,'count'),2);
 const second=await x.send(matches,'objectAtIndex:',1);assert.equal(await x.send(second,'numberOfRanges'),4);
 assert.deepEqual(await range(second,'rangeAtIndex:',1),[5,2]);assert.deepEqual(await range(second,'rangeAtIndex:',2),[8,2]);assert.deepEqual(await range(second,'rangeAtIndex:',3),[0x7fffffff,0]);
 assert.deepEqual(await range(await str('abcabc'),'rangeOfString:options:range:',await str('b'),0,2,4),[4,1]);
 assert.equal(await text(await x.send(regex,'stringByReplacingMatchesInString:options:range:withTemplate:',source,0,0,10,await str('$2:$1'))),'1:x, 22:yy');
 assert.equal(await x.send(regex,'numberOfMatchesInString:options:range:',source,0,5,5),1);
 assert.equal(await x.send(x.cls('NSRegularExpression'),'regularExpressionWithPattern:options:error:',await str('('),0,error),0);assert.ok(x.read(error));
});
