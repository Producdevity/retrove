import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

const VALID=1, ROUNDED=2, INFINITY=5, NEGATIVE=9, INDEFINITE=17;
const invalid=[0n,0,0,0n], infinity=[0n,0,INFINITY,0n], negative=[0n,0,NEGATIVE,0n], indefinite=[0n,0,INDEFINITE,0n];
const t=(value,timescale=1,flags=VALID,epoch=0)=>[BigInt(value),timescale,flags,BigInt(epoch)];
const wide=v=>{const n=BigInt.asUintN(64,BigInt(v)); return [Number(n&0xffffffffn),Number(n>>32n)];};
const words=([value,scale,flags,epoch])=>[...wide(value),scale>>>0,flags,...wide(epoch)];
const range=(start,duration)=>[start,duration];
const rangeWords=([start,duration])=>[...words(start),...words(duration)];
const double=n=>[...new Uint32Array(new Float64Array([n]).buffer)];

async function setup(test) {
  const x=await fixture(test), out=x.heap.zero(48);
  const time=at=>{const v=new DataView(x.cpu.read(at,24).slice().buffer); return [v.getBigInt64(0,true),v.getInt32(8,true),v.getUint32(12,true),v.getBigInt64(16,true)];};
  const call=(name,...args)=>{assert.equal(x.f('_CMTime'+name,out,...args),out); return time(out);};
  const callRange=(name,...args)=>{call(name,...args); return [time(out),time(out+24)];};
  return {...x,out,timeAt:at=>time(out+at),call,callRange,
    add:(a,b)=>call('Add',...words(a),...words(b)), subtract:(a,b)=>call('Subtract',...words(a),...words(b)),
    compare:(a,b)=>x.f('_CMTimeCompare',...words(a),...words(b))|0,
    convert:(a,scale,method=1)=>call('ConvertScale',...words(a),scale,method)};
}

test('adding and subtracting uses the least common timescale and rounds only when it must',async c=>{
  const {add,subtract}=await setup(c);
  assert.deepEqual(add(t(1,600),t(5,600)),t(6,600));
  assert.deepEqual(add(t(1,2),t(1,3)),t(5,6));
  assert.deepEqual(subtract(t(1,24),t(1,30)),t(1,120));
  assert.deepEqual(subtract(t(0,1),t(7,10)),t(-7,10));
  assert.deepEqual(add(t(1,2,VALID|ROUNDED),t(1,2)),t(2,2,VALID|ROUNDED));
  const [value,scale,flags]=add(t(1,2147483647),t(1,2147483646));
  assert.deepEqual([value,scale,flags],[1n,1000000000,VALID|ROUNDED]);
});

test('an overflowing sum halves its timescale, then becomes infinite',async c=>{
  const {add,subtract,call}=await setup(c), max=2n**63n-1n;
  assert.deepEqual(add(t(max,600),t(max,600)),t(max,300));
  assert.deepEqual(add(t(max,601),t(max,601)),t(max/601n*600n+(max%601n*600n+300n)/601n,300,VALID|ROUNDED));
  assert.deepEqual(add(t(max,1),t(1,1)),infinity);
  assert.deepEqual(subtract(t(-max,1),t(10,1)),negative);
  assert.deepEqual(call('Multiply',...words(t(max,4)),4),t(max,1));
});

test('infinite, indefinite and invalid operands follow the documented rules',async c=>{
  const {add,subtract}=await setup(c), one=t(1);
  assert.deepEqual(add(infinity,one),infinity); assert.deepEqual(add(one,negative),negative);
  assert.deepEqual(add(infinity,infinity),infinity); assert.deepEqual(add(infinity,negative),invalid);
  assert.deepEqual(subtract(infinity,infinity),invalid); assert.deepEqual(subtract(infinity,negative),infinity);
  assert.deepEqual(subtract(negative,infinity),negative); assert.deepEqual(subtract(one,infinity),negative);
  assert.deepEqual(add(indefinite,one),indefinite); assert.deepEqual(add(indefinite,infinity),infinity);
  assert.deepEqual(add(invalid,infinity),invalid); assert.deepEqual(add(one,invalid),invalid);
});

test('epochs: a duration keeps the epoch, equal epochs cancel and different ones are invalid',async c=>{
  const {add,subtract,compare,call}=await setup(c);
  assert.deepEqual(add(t(1,1,VALID,3),t(2)),t(3,1,VALID,3));
  assert.deepEqual(subtract(t(5,1,VALID,3),t(2,1,VALID,3)),t(3));
  assert.deepEqual(subtract(t(5,1,VALID,3),t(2,1,VALID,4)),invalid);
  assert.equal(compare(t(9,1,VALID,1),t(1,1,VALID,2)),-1);
  assert.deepEqual(call('MakeWithEpoch',...wide(-7),600,...wide(2n**40n)),t(-7,600,VALID,2n**40n));
});

test('comparison orders every time, also those without a value',async c=>{
  const {compare,call}=await setup(c);
  const order=[negative,t(-1),t(1,3),t(1,2),indefinite,infinity,invalid];
  order.forEach((a,i)=>order.forEach((b,j)=>assert.equal(compare(a,b),Math.sign(i-j),`${i} ${j}`)));
  assert.equal(compare(t(1,2),t(300,600)),0);
  assert.deepEqual(call('Minimum',...words(t(1,2)),...words(t(1,3))),t(1,3));
  assert.deepEqual(call('Maximum',...words(t(1,2)),...words(indefinite)),indefinite);
});

test('scale conversion supports every rounding method',async c=>{
  const {convert}=await setup(c);
  assert.deepEqual(convert(t(1,2),600),t(300,600));
  const expected={1:[3,-3,2],2:[2,-2,2],3:[3,-3,3],4:[2,-2,2],5:[3,-2,3],6:[2,-3,2]};
  for(const [method,[half,negativeHalf,quarter]] of Object.entries(expected)){
    assert.deepEqual(convert(t(5,2),1,+method),t(half,1,VALID|ROUNDED),method);
    assert.deepEqual(convert(t(-5,2),1,+method),t(negativeHalf,1,VALID|ROUNDED),method);
    assert.deepEqual(convert(t(9,4),1,+method),t(quarter,1,VALID|ROUNDED),method);
  }
  assert.deepEqual(convert(t(1,3),10,4),t(4,10,VALID|ROUNDED),'QuickTime rounds away towards a finer scale');
  assert.deepEqual(convert(t(-1,100),1,4),t(-1,1,VALID|ROUNDED),'and keeps negative times negative');
  assert.deepEqual(convert(infinity,600),infinity); assert.deepEqual(convert(t(1),0),invalid);
  assert.deepEqual(convert(t(2n**62n),600),infinity,'a value that does not fit the wanted scale'); assert.deepEqual(convert(t(-(2n**62n)),600),negative);
});

test('multiplying by integers, doubles and ratios',async c=>{
  const {call}=await setup(c);
  assert.deepEqual(call('Multiply',...words(t(3,30)),-2),t(-6,30));
  assert.deepEqual(call('Multiply',...words(infinity),-2),negative);
  assert.deepEqual(call('MultiplyByFloat64',...words(t(1,30)),...double(0.5)),t(2048,122880));
  assert.deepEqual(call('MultiplyByFloat64',...words(t(100000,100000)),...double(1/3)),t(33333,100000,VALID|ROUNDED));
  assert.deepEqual(call('MultiplyByFloat64',...words(indefinite),...double(2)),indefinite);
  assert.deepEqual(call('MultiplyByFloat64',...words(t(1)),...double(NaN)),invalid);
  assert.deepEqual(call('MultiplyByRatio',...words(t(10,30)),2,5),t(4,30));
  assert.deepEqual(call('MultiplyByRatio',...words(t(1,30)),1,7),t(1,210));
  assert.deepEqual(call('MultiplyByRatio',...words(t(1,30)),-1,0),negative);
  assert.deepEqual(call('MultiplyByRatio',...words(t(0,30)),1,0),invalid);
  assert.deepEqual(call('MultiplyByRatio',...words(infinity),-18,2),negative);
  assert.deepEqual(call('AbsoluteValue',...words(t(-4,30,VALID|ROUNDED))),t(4,30,VALID|ROUNDED));
  assert.deepEqual(call('AbsoluteValue',...words(negative)),infinity);
});

test('ranges: making, joining, intersecting and testing for times',async c=>{
  const {call,callRange,f}=await setup(c), a=range(t(2),t(4)), b=range(t(9,2),t(10)), far=range(t(100),t(1));
  assert.deepEqual(callRange('RangeMake',...words(t(2)),...words(t(4))),a);
  assert.deepEqual(callRange('RangeMake',...words(t(2)),...words(t(4,1,VALID,1))),[invalid,invalid]);
  assert.deepEqual(callRange('RangeFromTimeToTime',...words(t(1,2)),...words(t(2))),[t(1,2),t(3,2)]);
  assert.deepEqual(call('RangeGetEnd',...rangeWords(b)),t(29,2));
  assert.deepEqual(callRange('RangeGetUnion',...rangeWords(a),...rangeWords(b)),[t(2),t(25,2)]);
  assert.deepEqual(callRange('RangeGetIntersection',...rangeWords(a),...rangeWords(b)),[t(9,2),t(3,2)]);
  assert.deepEqual(callRange('RangeGetIntersection',...rangeWords(a),...rangeWords(far)),[t(0),t(0)]);
  assert.deepEqual(callRange('RangeGetIntersection',...rangeWords(a),...rangeWords(range(invalid,invalid))),[t(0),t(0)]);
  assert.deepEqual(callRange('RangeGetUnion',...rangeWords(a),...rangeWords(range(t(3),infinity))),[t(2),infinity]);
  const contains=(r,time)=>f('_CMTimeRangeContainsTime',...rangeWords(r),...words(time));
  assert.deepEqual([t(2),t(59,10),t(6),t(1),invalid].map(time=>contains(a,time)),[1,1,0,0,0]);
  const containsRange=(r,s)=>f('_CMTimeRangeContainsTimeRange',...rangeWords(r),...rangeWords(s));
  assert.equal(containsRange(a,range(t(3),t(3))),1); assert.equal(containsRange(a,b),0);
  assert.equal(containsRange(range(t(0),t(0)),range(t(0),t(0))),0,'an empty range contains nothing');
  const equal=(r,s)=>f('_CMTimeRangeEqual',...rangeWords(r),...rangeWords(s));
  assert.equal(equal(a,range(t(4,2),t(2400,600))),1); assert.equal(equal(a,b),0);
});

test('times clamp to a range and map linearly between ranges',async c=>{
  const {call}=await setup(c), from=range(t(10),t(4)), to=range(t(100),t(6));
  const clamp=(time,r)=>call('ClampToRange',...words(time),...rangeWords(r));
  assert.deepEqual([t(1),t(11),t(99)].map(time=>clamp(time,from)),[t(10),t(11),t(14)]);
  assert.deepEqual(clamp(t(1),range(t(1),t(0))),invalid); assert.deepEqual(clamp(indefinite,from),indefinite);
  const map=(time,a,b)=>call('MapTimeFromRangeToRange',...words(time),...rangeWords(a),...rangeWords(b));
  assert.deepEqual([t(10),t(12),t(14),t(11)].map(time=>map(time,from,to)),[t(100),t(103),t(106),t(203,2)]);
  assert.deepEqual(map(t(12),range(t(10),infinity),range(t(5),infinity)),t(7));
  assert.deepEqual(map(t(12),range(t(10),t(0)),to),invalid);
  assert.deepEqual(map(t(12,1,VALID,1),from,to),invalid); assert.deepEqual(map(infinity,from,to),infinity);
  const duration=(time,a,b)=>call('MapDurationFromRangeToRange',...words(time),...rangeWords(a),...rangeWords(b));
  assert.deepEqual(duration(t(2),from,range(t(0),t(0))),invalid); assert.deepEqual(duration(t(2),from,to),t(3)); assert.deepEqual(duration(t(1,3),range(t(0),t(7)),to),t(2,7*3).with(0,6n));
});

test('dictionaries keep all 64 bits of a time, and descriptions name its value',async c=>{
  const x=await setup(c), time=t(2n**62n+1n,600,VALID|ROUNDED,-3);
  const fromDictionary=async(name,d)=>{assert.equal(await x.f('_CMTime'+name+'FromDictionary',x.out,d),x.out); return name==='Make'?[x.timeAt(0)]:[x.timeAt(0),x.timeAt(24)];};
  const dictionary=await x.f('_CMTimeCopyAsDictionary',...words(time),0);
  assert.equal(await x.send(dictionary,'count'),4);
  assert.deepEqual(await fromDictionary('Make',dictionary),[time]);
  const key=x.read(x.objc.resolveData('_kCMTimeScaleKey'));
  assert.equal(await x.send(await x.send(dictionary,'objectForKey:',key),'intValue'),600);
  const nested=await x.f('_CMTimeRangeCopyAsDictionary',...rangeWords(range(t(1,2),infinity)),0);
  assert.deepEqual(await fromDictionary('RangeMake',nested),range(t(1,2),infinity));
  assert.deepEqual(await fromDictionary('RangeMake',dictionary),[invalid,invalid]);
  assert.deepEqual(await fromDictionary('Make',0),[invalid]);
  const text=await x.f('_CMTimeCopyDescription',0,...words(t(900,600)));
  assert.equal(Buffer.from(x.cpu.read(await x.send(text,'UTF8String'),17)).toString(),'{900/600 = 1.500}');
});

test('CMTimeShow and CMTimeRangeShow print to the guest output',async c=>{
  const lines=[], x=await fixture(c,undefined,undefined,{diagnostic:(...entry)=>lines.push(entry)});
  x.f('_CMTimeShow',...words(t(1,4))); x.f('_CMTimeRangeShow',...rangeWords(range(t(0),t(3,2,VALID|ROUNDED))));
  assert.deepEqual(lines,[['debug','guest-output','{1/4 = 0.250}'],['debug','guest-output','{{0/1 = 0.000}, {3/2 = 1.500, rounded}}']]);
});
