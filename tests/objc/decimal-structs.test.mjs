import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';
const WORDS=5;
async function setup(t){
 const x=await fixture(t),str=v=>x.send(x.cls('NSString'),'stringWithUTF8String:',x.heap.string(v));
 const text=async p=>readString(x.cpu,await x.send(p,'UTF8String'));
 const decimal=async v=>{const at=x.heap.zero(WORDS*4),n=await x.send(x.cls('NSDecimalNumber'),'decimalNumberWithString:',await str(v));await x.f('_objc_msgSend_stret',at,n,x.sel('decimalValue'));return at;};
 const words=at=>Array.from({length:WORDS},(_,i)=>x.read(at+i*4));
 const show=async at=>text(await x.f('_NSDecimalString',at,0));
 return {x,str,text,decimal,words,show};
}
test('decimalValue writes the NSDecimal layout and initWithDecimal: reads it back',async t=>{
 const {x,text,decimal,words}=await setup(t),value=await decimal('123.45');
 assert.deepEqual(words(value),[0x21fe,0x3039,0,0,0]);
 const n=await x.send(await x.send(x.cls('NSDecimalNumber'),'alloc'),'initWithDecimal:',...words(value));
 assert.equal(await text(await x.send(n,'stringValue')),'123.45');
 const nan=x.heap.zero(WORDS*4);await x.f('_objc_msgSend_stret',nan,await x.send(x.cls('NSDecimalNumber'),'notANumber'),x.sel('decimalValue'));
 assert.deepEqual(words(nan),[0x1000,0,0,0,0]);
 const seven=x.heap.zero(WORDS*4);await x.f('_objc_msgSend_stret',seven,await x.send(x.cls('NSNumber'),'numberWithInt:',-7),x.sel('decimalValue'));
 assert.deepEqual(words(seven),[0x3100,7,0,0,0]);
});
test('NSDecimal arithmetic, rounding and comparison report calculation errors',async t=>{
 const {x,decimal,show}=await setup(t),result=x.heap.zero(WORDS*4);
 const a=await decimal('123.45'),b=await decimal('0.55'),zero=await decimal('0'),two=await decimal('2');
 assert.equal(await x.f('_NSDecimalAdd',result,a,b,0),0);assert.equal(await show(result),'124');
 assert.equal(await x.f('_NSDecimalSubtract',result,a,b,0),0);assert.equal(await show(result),'122.9');
 assert.equal(await x.f('_NSDecimalMultiply',result,a,two,0),0);assert.equal(await show(result),'246.9');
 assert.equal(await x.f('_NSDecimalDivide',result,a,zero,0),4);assert.equal(await show(result),'NaN');
 assert.equal(await x.f('_NSDecimalPower',result,two,10,0),0);assert.equal(await show(result),'1024');
 assert.equal(await x.f('_NSDecimalMultiplyByPowerOf10',result,a,3,0),0);assert.equal(await show(result),'123450');
 assert.equal(await x.f('_NSDecimalMultiplyByPowerOf10',result,a,0xfffe,0),0);assert.equal(await show(result),'1.2345');
 await x.f('_NSDecimalRound',result,a,1,0);assert.equal(await show(result),'123.5');
 await x.f('_NSDecimalRound',result,await decimal('2.25'),1,3);assert.equal(await show(result),'2.2');
 assert.equal(await x.f('_NSDecimalCompare',a,b),1);assert.equal(await x.f('_NSDecimalCompare',b,a),-1);assert.equal(await x.f('_NSDecimalCompare',a,a),0);
});
test('NSDecimalNormalize aligns exponents, NSDecimalCompact undoes it and NSDecimalString honours the separator',async t=>{
 const {x,str,text,decimal,words,show}=await setup(t),left=await decimal('1.5'),right=await decimal('200');
 assert.equal(await x.f('_NSDecimalNormalize',left,right,0),0);
 assert.deepEqual(words(left),[0x21ff,15,0,0,0]);assert.deepEqual(words(right),[0x01ff,2000,0,0,0]);
 await x.f('_NSDecimalCompact',right);assert.deepEqual(words(right),[0x2102,2,0,0,0]);
 const copy=x.heap.zero(WORDS*4);await x.f('_NSDecimalCopy',copy,left);assert.equal(await show(copy),'1.5');
 const locale=await x.send(x.cls('NSDictionary'),'dictionaryWithObject:forKey:',await str(','),await str('NSDecimalSeparator'));
 assert.equal(await text(await x.f('_NSDecimalString',left,locale)),'1,5');
});
