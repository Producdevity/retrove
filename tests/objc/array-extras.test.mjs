import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
const BLOCK=0x9000;
const NOT_FOUND=0x7fffffff;
const setup=async(t,body=()=>0)=>{
 const holder={};const x=await fixture(t,(address,args)=>address===BLOCK?holder.body(args):undefined);holder.body=args=>body(args,x);
 const block=x.heap.zero(20);x.write(block+12,BLOCK);return {x,block,...guestValues(x)};
};
const indexes=async(x,set)=>{const out=[];for(let i=await x.send(set,'firstIndex');i!==NOT_FOUND;i=await x.send(set,'indexGreaterThanIndex:',i))out.push(i);return out;};
const indexSet=async(x,values)=>{const set=await x.send(x.cls('NSMutableIndexSet'),'indexSet');for(const v of values)await x.send(set,'addIndex:',v);return set;};
test('arrays search and enumerate with options and index sets',async t=>{
 const calls=[];const {x,block,str,array,texts,number}=await setup(t,async([,object,index],x)=>{calls.push(index);return Number(await x.send(object,'intValue')>=2);});
 const values=await array([await number(1),await number(2),await number(3),await number(2)]);
 assert.equal(await x.send(values,'indexOfObjectPassingTest:',block),1);assert.deepEqual(calls,[0,1]);
 calls.length=0;assert.equal(await x.send(values,'indexOfObjectWithOptions:passingTest:',2,block),3);assert.deepEqual(calls,[3]);
 assert.deepEqual(await indexes(x,await x.send(values,'indexesOfObjectsPassingTest:',block)),[1,2,3]);
 assert.deepEqual(await indexes(x,await x.send(values,'indexesOfObjectsAtIndexes:options:passingTest:',await indexSet(x,[0,2]),0,block)),[2]);
 calls.length=0;await x.send(values,'enumerateObjectsWithOptions:usingBlock:',2,block);assert.deepEqual(calls,[3,2,1,0]);
 calls.length=0;await x.send(values,'enumerateObjectsAtIndexes:options:usingBlock:',await indexSet(x,[1,3]),0,block);assert.deepEqual(calls,[1,3]);
 await assert.rejects(async()=>x.send(values,'objectsAtIndexes:',await indexSet(x,[9])),/NSRangeException/);
 assert.equal(await x.send(await x.send(values,'objectsAtIndexes:',await indexSet(x,[0,2])),'count'),2);
 assert.equal(await x.send(values,'firstObjectCommonWithArray:',await array([await number(9)])),0);
});
test('binary search reports first, last and insertion positions',async t=>{
 const {x,block,array,number}=await setup(t,async ([,a,b],x)=>x.send(a,'compare:',b));
 const values=await array([1,2,2,2,5].map(v=>number(v)).length?await Promise.all([1,2,2,2,5].map(v=>number(v))):[]);
 const search=async(v,location,length,options)=>x.send(values,'indexOfObject:inSortedRange:options:usingComparator:',await number(v),location,length,options,block);
 assert.equal(await search(2,0,5,0x100),1);assert.equal(await search(2,0,5,0x200),3);assert.equal(await search(2,0,5,0x400|0x200),4);
 assert.equal(await search(3,0,5,0),NOT_FOUND);assert.equal(await search(3,0,5,0x400),4);assert.equal(await search(9,0,5,0x400),5);
 await assert.rejects(async()=>search(2,3,9,0),/NSRangeException/);await assert.rejects(async()=>search(2,0,5,0x300),/InvalidArgument/);
});
test('mutable arrays edit by index set and range',async t=>{
 const {x,str,array,texts}=await setup(t),letters=async s=>array(await Promise.all([...s].map(c=>str(c))));
 const values=await letters('abcdef');
 await x.send(values,'removeObjectsAtIndexes:',await indexSet(x,[1,4]));assert.deepEqual(await texts(values),['a','c','d','f']);
 await x.send(values,'insertObjects:atIndexes:',await letters('XY'),await indexSet(x,[0,3]));assert.deepEqual(await texts(values),['X','a','c','Y','d','f']);
 await x.send(values,'replaceObjectsAtIndexes:withObjects:',await indexSet(x,[1,2]),await letters('12'));assert.deepEqual(await texts(values),['X','1','2','Y','d','f']);
 await x.send(values,'replaceObjectsInRange:withObjectsFromArray:',1,2,await letters('pqr'));assert.deepEqual(await texts(values),['X','p','q','r','Y','d','f']);
 await x.send(values,'replaceObjectsInRange:withObjectsFromArray:range:',0,1,await letters('abc'),2,1);assert.deepEqual(await texts(values),['c','p','q','r','Y','d','f']);
 await x.send(values,'removeObject:inRange:',await str('q'),0,2);assert.equal(await x.send(values,'count'),7);
 await x.send(values,'removeObject:inRange:',await str('q'),0,3);assert.equal(await x.send(values,'count'),6);
 const same=await str('p');await x.send(values,'addObject:',same);await x.send(values,'removeObjectIdenticalTo:',same);assert.equal(await x.send(values,'count'),6);
 const list=x.heap.zero(8);x.write(list,0);x.write(list+4,2);await x.send(values,'removeObjectsFromIndices:numIndices:',list,2);assert.deepEqual(await texts(values),['p','Y','d','f']);
 await assert.rejects(async()=>x.send(values,'removeObjectsAtIndexes:',await indexSet(x,[7])),/NSRangeException/);
 await assert.rejects(async()=>x.send(values,'replaceObjectsInRange:withObjectsFromArray:',4,5,await letters('a')),/NSRangeException/);
 await assert.rejects(async()=>x.send(values,'insertObjects:atIndexes:',await letters('a'),await indexSet(x,[1,2])),/InvalidArgument/);
});
test('sort descriptors order by key, direction and comparator',async t=>{
 const {x,block,str,array,texts,number}=await setup(t,async ([,a,b],x)=>x.send(b,'compare:',a));
 const person=async(name,age)=>{const map=await x.send(x.cls('NSMutableDictionary'),'dictionary');await x.send(map,'setObject:forKey:',await str(name),await str('name'));await x.send(map,'setObject:forKey:',await number(age),await str('age'));return map;};
 const people=await array([await person('b',2),await person('a',2),await person('c',1)]);
 const D=x.cls('NSSortDescriptor'),make=async(key,asc)=>x.send(D,'sortDescriptorWithKey:ascending:',await str(key),asc);
 const names=async list=>texts(await x.send(list,'valueForKey:',await str('name')));
 assert.deepEqual(await names(await x.send(people,'sortedArrayUsingDescriptors:',await array([await make('age',1),await make('name',0)]))),['c','b','a']);
 await x.send(people,'sortUsingDescriptors:',await array([await make('name',1)]));assert.deepEqual(await names(people),['a','b','c']);
 const reversed=await x.send(await make('name',1),'reversedSortDescriptor');assert.equal(await x.send(reversed,'ascending'),0);assert.equal(await x.send(await make('age',1),'compareObject:toObject:',people.valueOf()&&await x.send(people,'objectAtIndex:',0),await x.send(people,'objectAtIndex:',2)),1);
 const custom=await x.send(await x.send(D,'alloc'),'initWithKey:ascending:comparator:',await str('name'),1,block);
 await x.send(people,'sortUsingDescriptors:',await array([custom]));assert.deepEqual(await names(people),['c','b','a']);
});
test('sort options and extension filters work on arrays',async t=>{
 const {x,block,str,array,texts}=await setup(t,async ([,a,b],x)=>x.send(a,'compare:',b));
 const names=await array([await str('b.png'),await str('a.txt'),await str('c.PNG')]);
 assert.deepEqual(await texts(await x.send(names,'sortedArrayWithOptions:usingComparator:',16,block)),['a.txt','b.png','c.PNG']);
 assert.deepEqual(await texts(await x.send(names,'pathsMatchingExtensions:',await array([await str('png')]))),['b.png']);
 await x.send(names,'sortWithOptions:usingComparator:',0,block);assert.deepEqual(await texts(names),['a.txt','b.png','c.PNG']);
});
