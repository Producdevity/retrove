import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
const BLOCK=0x9000;
/** A fixture whose guest blocks run `body(args)` in JavaScript. */
const setup=async(t,body=()=>0)=>{
 const holder={};const x=await fixture(t,(address,args)=>address===BLOCK?holder.body(args):undefined);holder.body=args=>body(args,x);
 const block=x.heap.zero(20);x.write(block+12,BLOCK);return {x,block,...guestValues(x)};
};
test('arrays slice, exchange and sort with a comparator block',async t=>{
 const {x,block,str,array,texts}=await setup(t,async([,a,b],x)=>x.send(a,'compare:',b));
 const values=await array([await str('c'),await str('a'),await str('b')]);
 assert.deepEqual(await texts(await x.send(values,'subarrayWithRange:',1,2)),['a','b']);await assert.rejects(async()=>x.send(values,'subarrayWithRange:',2,2),/bounds/);
 await x.send(values,'exchangeObjectAtIndex:withObjectAtIndex:',0,2);assert.deepEqual(await texts(values),['b','a','c']);
 assert.deepEqual(await texts(await x.send(values,'sortedArrayUsingComparator:',block)),['a','b','c']);assert.deepEqual(await texts(values),['b','a','c']);
 await x.send(values,'sortUsingComparator:',block);assert.deepEqual(await texts(values),['a','b','c']);
 const copy=await x.send(await x.send(x.cls('NSArray'),'alloc'),'initWithArray:copyItems:',values,1);assert.deepEqual(await texts(copy),['a','b','c']);await x.send(copy,'release');
});
test('dictionaries filter and sort keys with blocks and drop several keys',async t=>{
 let mode='test';const {x,block,str,array,texts,number}=await setup(t,async(args,x)=>mode==='test'?Number(await x.send(args[2],'intValue')>1):x.send(args[1],'compare:',args[2]));
 const map=await x.send(x.cls('NSMutableDictionary'),'dictionary');for(const [key,value] of [['a',3],['b',1],['c',2]])await x.send(map,'setObject:forKey:',await number(value),await str(key));
 const passing=await x.send(map,'keysOfEntriesPassingTest:',block);assert.equal(await x.send(passing,'count'),2);assert.ok(await x.send(passing,'member:',await str('c')));assert.equal(await x.send(passing,'member:',await str('b')),0);
 mode='sort';assert.deepEqual(await texts(await x.send(map,'keysSortedByValueUsingComparator:',block)),['b','c','a']);
 await x.send(map,'removeObjectsForKeys:',await array([await str('a'),await str('b'),await str('missing')]));assert.equal(await x.send(map,'count'),1);
});
test('counted sets keep one member per equal object and balance additions',async t=>{
 const {x,str,array}=await setup(t),set=await x.send(await x.send(x.cls('NSCountedSet'),'alloc'),'initWithArray:',await array([await str('a'),await str('b'),await str('a')]));
 assert.equal(await x.send(set,'count'),2);assert.equal(await x.send(set,'countForObject:',await str('a')),2);
 await x.send(set,'removeObject:',await str('a'));assert.equal(await x.send(set,'countForObject:',await str('a')),1);await x.send(set,'removeObject:',await str('a'));
 assert.equal(await x.send(set,'countForObject:',await str('a')),0);assert.equal(await x.send(set,'count'),1);await x.send(set,'release');assert.equal(x.heap.live.has(set),false);
});
test('ordered sets drop duplicates and keep insertion order',async t=>{
 const {x,str,array,texts}=await setup(t),set=await x.send(x.cls('NSMutableOrderedSet'),'orderedSetWithArray:',await array([await str('b'),await str('a'),await str('b')]));
 assert.deepEqual(await texts(set),['b','a']);await x.send(set,'addObject:',await str('a'));await x.send(set,'insertObject:atIndex:',await str('c'),0);assert.deepEqual(await texts(await x.send(set,'array')),['c','b','a']);
 assert.equal(await x.send(set,'containsObject:',await str('b')),1);await x.send(set,'removeObjectAtIndex:',1);assert.deepEqual(await texts(set),['c','a']);
 const minus=await x.send(x.cls('NSMutableSet'),'setWithArray:',set);await x.send(minus,'minusSet:',await x.send(x.cls('NSSet'),'setWithArray:',await array([await str('c')])));assert.equal(await x.send(minus,'count'),1);
});
test('predicates compare key paths, text and lists',async t=>{
 const {x,str,array,texts,number}=await setup(t),item=async(name,age)=>{const map=await x.send(x.cls('NSMutableDictionary'),'dictionary');await x.send(map,'setObject:forKey:',await str(name),await str('name'));await x.send(map,'setObject:forKey:',await number(age),await str('age'));return map;};
 const people=await array([await item('Anna',30),await item('bob',20),await item('Carl',40)]);
 const names=async(format,...args)=>texts(await x.send(await x.send(people,'filteredArrayUsingPredicate:',await x.send(x.cls('NSPredicate'),'predicateWithFormat:',await str(format),...args)),'valueForKey:',await str('name')));
 assert.deepEqual(await names('age > 25 AND NOT name BEGINSWITH[c] "a"'),['Carl']);assert.deepEqual(await names('name == %@ || age == %d',await str('bob'),30),['Anna','bob']);
 assert.deepEqual(await names('%K CONTAINS[cd] %@',await str('name'),await str('B')),['bob']);assert.deepEqual(await names('name MATCHES "[A-Z].*" && name LIKE "*r?"'),['Carl']);
 assert.deepEqual(await names('age IN {20, 40}'),['bob','Carl']);assert.deepEqual(await names('age BETWEEN {25, 35}'),['Anna']);assert.deepEqual(await names('missing == nil AND TRUEPREDICATE'),['Anna','bob','Carl']);
 await assert.rejects(async()=>names('age >>'),/parse/);
 const self=await x.send(x.cls('NSPredicate'),'predicateWithFormat:',await str('SELF ENDSWITH "x"'));assert.equal(await x.send(self,'evaluateWithObject:',await str('box')),1);assert.equal(await x.send(self,'evaluateWithObject:',await str('cat')),0);
});
