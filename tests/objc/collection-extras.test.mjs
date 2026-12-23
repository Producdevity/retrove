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
test('collections print the way NSLog shows them',async t=>{
 const {x,str,text,array,number}=await setup(t),map=await x.send(x.cls('NSMutableDictionary'),'dictionary');
 await x.send(map,'setObject:forKey:',await number(2),await str('b key'));await x.send(map,'setObject:forKey:',await array([await str('x'),await str('')]),await str('a'));
 assert.equal(await text(await x.send(map,'description')),'{\n    a =     (\n        x,\n        ""\n    );\n    "b key" = 2;\n}');
 assert.equal(await text(await x.send(await x.send(x.cls('NSArray'),'array'),'description')),'(\n)');
 assert.equal(await text(await x.send(map,'descriptionInStringsFileFormat')),'"a" = "(\\n    x,\\n    \\"\\"\\n)";\n"b key" = "2";');
 assert.equal(await text(await x.send(await array([await str('é')]),'descriptionWithLocale:',0)),'(\n    "\\U00e9"\n)');
 const set=await x.send(x.cls('NSSet'),'setWithObject:',await str('a'));assert.equal(await text(await x.send(set,'description')),'{(\n    a\n)}');
});
test('dictionaries accept NSNumber keys by value and build from parallel lists',async t=>{
 const {x,str,array,number}=await setup(t),map=await x.send(x.cls('NSMutableDictionary'),'dictionary');
 await x.send(map,'setObject:forKey:',await str('one'),await number(1));await x.send(map,'setObject:forKey:',await str('uno'),await number(1));
 assert.equal(await x.send(map,'count'),1);assert.equal(await x.send(await x.send(map,'objectForKey:',await number(1)),'length'),3);
 const built=await x.send(await x.send(x.cls('NSDictionary'),'alloc'),'initWithObjects:forKeys:',await array([await str('v1'),await str('v2')]),await array([await str('k1'),await str('k2')]));
 assert.equal(await x.send(built,'count'),2);
 await assert.rejects(async()=>x.send(await x.send(x.cls('NSDictionary'),'alloc'),'initWithObjects:forKeys:',await array([await str('v')]),await array([])),/InvalidArgument/);
 const values=x.heap.zero(8),keys=x.heap.zero(8);assert.equal(await x.send(built,'getObjects:andKeys:',values,keys),undefined);assert.ok(x.read(values)&&x.read(keys));
});
test('dictionaries enumerate with options and sort keys by value with a block',async t=>{
 const seen=[];let mode='enumerate';const {x,block,str,texts,number}=await setup(t,async (args,x)=>{
  if(mode==='sort')return x.send(args[1],'compare:',args[2]);seen.push(await x.send(args[1],'UTF8String'));return Number(args[2]!==undefined&&(await x.send(args[2],'intValue'))>1);});
 const map=await x.send(x.cls('NSMutableDictionary'),'dictionary');for(const [k,v] of [['a',3],['b',1],['c',2]])await x.send(map,'setObject:forKey:',await number(v),await str(k));
 await x.send(map,'enumerateKeysAndObjectsWithOptions:usingBlock:',2,block);assert.equal(seen.length,3);
 mode='sort';assert.deepEqual(await texts(await x.send(map,'keysSortedByValueWithOptions:usingComparator:',0,block)),['b','c','a']);
 mode='test';const keys=await x.send(map,'keysOfEntriesWithOptions:passingTest:',0,block);assert.equal(await x.send(keys,'count'),2);
});
test('sets build from counts, derive new sets and filter',async t=>{
 const {x,str,array,number}=await setup(t),words=x.heap.zero(12);
 for(const [i,v] of ['a','b','a'].entries())x.write(words+i*4,await str(v));
 const set=await x.send(x.cls('NSSet'),'setWithObjects:count:',words,3);assert.equal(await x.send(set,'count'),2);
 const bigger=await x.send(set,'setByAddingObject:',await str('c'));assert.equal(await x.send(bigger,'count'),3);assert.equal(await x.send(set,'count'),2);
 assert.equal(await x.send(await x.send(set,'setByAddingObjectsFromArray:',await array([await str('a'),await str('z')])),'count'),3);
 const mutable=await x.send(x.cls('NSMutableSet'),'setWithSet:',set);await x.send(mutable,'setSet:',bigger);assert.equal(await x.send(mutable,'count'),3);
 x.write(words,0);await assert.rejects(async()=>x.send(await x.send(x.cls('NSSet'),'alloc'),'initWithObjects:count:',words,1),/InvalidArgument/);
});
test('sets filter by test block and sort by descriptors',async t=>{
 const {x,block,array,list,number}=await setup(t,async ([,object],x)=>Number(await x.send(object,'intValue')>1));
 const set=await x.send(x.cls('NSSet'),'setWithArray:',await array([await number(1),await number(2),await number(3)]));
 assert.equal(await x.send(await x.send(set,'objectsPassingTest:',block),'count'),2);
 const descriptor=await x.send(x.cls('NSSortDescriptor'),'sortDescriptorWithKey:ascending:',0,0);
 const sorted=await x.send(set,'sortedArrayUsingDescriptors:',await array([descriptor]));assert.deepEqual(await Promise.all((await list(sorted)).map(n=>x.send(n,'intValue'))),[3,2,1]);
});
test('index sets answer range queries and combine',async t=>{
 const {x,block}=await setup(t),set=await indexSet(x,[1,2,3,7,9]);
 assert.equal(await x.send(set,'containsIndexesInRange:',1,3),1);assert.equal(await x.send(set,'containsIndexesInRange:',1,4),0);
 assert.equal(await x.send(set,'countOfIndexesInRange:',2,6),3);assert.equal(await x.send(set,'intersectsIndexesInRange:',4,2),0);
 assert.equal(await x.send(set,'indexGreaterThanOrEqualToIndex:',7),7);assert.equal(await x.send(set,'indexLessThanOrEqualToIndex:',6),3);assert.equal(await x.send(set,'indexGreaterThanOrEqualToIndex:',10),NOT_FOUND);
 const copy=await x.send(await x.send(x.cls('NSIndexSet'),'alloc'),'initWithIndexSet:',set);assert.deepEqual(await indexes(x,copy),[1,2,3,7,9]);assert.equal(await x.send(copy,'isEqual:',set),1);
 assert.equal(await x.send(set,'containsIndexes:',await indexSet(x,[2,9])),1);assert.equal(await x.send(set,'containsIndexes:',await indexSet(x,[2,8])),0);
 await x.send(set,'addIndexes:',await indexSet(x,[20]));await x.send(set,'removeIndexes:',await indexSet(x,[1,9]));await x.send(set,'removeIndexesInRange:',3,10);assert.deepEqual(await indexes(x,set),[2,20]);
 await x.send(set,'shiftIndexesStartingAtIndex:by:',10,5);assert.deepEqual(await indexes(x,set),[2,25]);await x.send(set,'shiftIndexesStartingAtIndex:by:',25,-3);assert.deepEqual(await indexes(x,set),[2,22]);
 assert.match(await guestValues(x).text(await x.send(await indexSet(x,[1,2,5]),'description')),/number of indexes: 3 \(in 2 ranges\), indexes: \(1-2 5\)/);
});
test('index sets enumerate, search and extract with blocks',async t=>{
 const seen=[];const {x,block}=await setup(t,async ([,a,b,c])=>{seen.push([a,b]);return Number(a===7);});
 const set=await indexSet(x,[1,2,7,8]);
 await x.send(set,'enumerateIndexesWithOptions:usingBlock:',2,block);assert.deepEqual(seen.map(s=>s[0]),[8,7,2,1]);
 seen.length=0;await x.send(set,'enumerateIndexesInRange:options:usingBlock:',2,6,0,block);assert.deepEqual(seen.map(s=>s[0]),[2,7]);
 seen.length=0;await x.send(set,'enumerateRangesUsingBlock:',block);assert.deepEqual(seen,[[1,2],[7,2]]);
 assert.equal(await x.send(set,'indexPassingTest:',block),7);assert.deepEqual(await indexes(x,await x.send(set,'indexesPassingTest:',block)),[7]);
 const out=x.heap.zero(16),range=x.heap.zero(8);x.write(range,2);x.write(range+4,6);
 assert.equal(await x.send(set,'getIndexes:maxCount:inIndexRange:',out,1,range),1);assert.equal(x.read(out),2);assert.deepEqual([x.read(range),x.read(range+4)],[3,5]);
});
test('enumerators hand back the remaining objects',async t=>{
 const {x,str,array,texts}=await setup(t),list=await array([await str('a'),await str('b'),await str('c')]),walker=await x.send(list,'objectEnumerator');
 await x.send(walker,'nextObject');assert.deepEqual(await texts(await x.send(walker,'allObjects')),['b','c']);assert.equal(await x.send(walker,'nextObject'),0);
});
test('filters leave out members that another thread removed meanwhile',async t=>{
 let during=async()=>{};const {x,block,array,number}=await setup(t,async()=>{const meanwhile=during;during=async()=>{};await meanwhile();return 0;});
 x.objc.setDispatch({copy:async value=>value,release:async()=>{}});x.write(block,x.cls('NSGlobalBlock'));
 const predicate=await x.send(x.cls('NSPredicate'),'predicateWithBlock:',block),members=await array([await number(1),await number(2),await number(3)]);
 for(const name of ['NSMutableArray','NSMutableSet','NSMutableOrderedSet']){
  const all=await x.send(await x.send(x.cls(name),'alloc'),'initWithArray:',members);
  during=async()=>{await x.send(all,'removeObject:',await x.send(members,'objectAtIndex:',0));await x.send(all,'addObject:',await number(4));};
  await x.send(all,'filterUsingPredicate:',predicate);
  assert.equal(await x.send(all,'count'),1,name);
 }
});
