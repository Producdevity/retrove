import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const BLOCK=0x9000;
test('block observers receive matching notifications until removed',async t=>{
 const seen=[];const holder={};let values;
 const x=await fixture(t,(address,args)=>address===BLOCK?holder.body(args):undefined);
 holder.body=async([,note])=>{seen.push(await values.text(await x.send(note,'name')));return 0;};
 let held=0;
 x.objc.setDispatch({copy: async value => { held++; return value; }, release: async () => { held--; }, pollMain: async () => {}});
 values=guestValues(x);const {str}=values;
 const block=x.heap.zero(20);x.write(block+12,BLOCK);
 const center=await x.send(x.cls('NSNotificationCenter'),'defaultCenter');
 const observer=await x.send(center,'addObserverForName:object:queue:usingBlock:',await str('Ping'),0,0,block);
 assert.notEqual(observer,0);
 await x.send(center,'postNotificationName:object:',await str('Ping'),0);
 await x.send(center,'postNotificationName:object:',await str('Other'),0);
 assert.deepEqual(seen,['Ping']);assert.equal(held,1);
 await x.send(center,'removeObserver:',observer);
 await x.send(center,'postNotificationName:object:',await str('Ping'),0);
 assert.deepEqual(seen,['Ping']);
 assert.equal(held,0);
});
