import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {audioFiles,inspectAudioFile,tag} from '../src/runtime/audio/files/audio-file.ts';
import {read32,write32} from '../src/runtime/memory/guest-memory.ts';

const LINEAR16={rate:44100,format:'lpcm',flags:12,packetBytes:4,packetFrames:1,frameBytes:4,channels:2,bits:16};
const ramp=(n,seed=0)=>Uint8Array.from({length:n},(_,i)=>(i*7+3+seed)&255);

/** AudioFile over a one-file disk, whose reads and writes are short. */
function fixture(existing) {
  const b=new Uint8Array(1<<20), view=new DataView(b.buffer); let next=0x40000, disk=existing??null, position=0;
  const cpu={read:(p,n)=>b.slice(p,p+n),write:(p,v)=>b.set(v,p)}, live=new Set();
  const heap={alloc(n){const p=next; next+=(n+15)&~7; live.add(p); return p;},zero(n){return heap.alloc(n);},free:p=>assert.ok(live.delete(p))};
  const put=(at,bytes)=>{const size=Math.max(disk.length,at+bytes.length), grown=new Uint8Array(size); grown.set(disk); grown.set(bytes,at); disk=grown;};
  const resize=n=>{const cut=new Uint8Array(n); cut.set(disk.subarray(0,n)); disk=cut;};
  let error=0; const open=new Set();
  const io={path:async()=>'/Documents/out.caf',errno:()=>error,allocate:heap.alloc,free:heap.free,read:cpu.read,write:cpu.write,word:p=>read32(cpu,p),
    string:value=>{const p=heap.alloc(value.length+1); cpu.write(p,new TextEncoder().encode(value+'\0')); return p;},
    invoke:async(name,a)=>{
      if(name==='_open'){
        if(disk&&a[1]&0x800){error=17; return -1;}
        if(!disk&&!(a[1]&0x200)){error=2; return -1;}
        if(!disk||a[1]&0x400) disk=new Uint8Array();
        open.add(5); return 5;
      }
      if(name==='_close'){open.delete(5); return 0;}
      if(name==='_lseek'){position=a[1]; return BigInt(position);}
      if(name==='_read'){const got=disk.subarray(position,position+Math.min(a[2],1000)); position+=got.length; cpu.write(a[1],got); return got.length;}
      if(name==='_write'){const n=Math.min(a[2],1000); put(position,cpu.read(a[1],n)); position+=n; return n;}
      if(name==='_ftruncate'){resize(a[1]); return 0;}
      throw Error(name);
    }};
  const READ=1,WRITE=2,SIZE=3,RESIZE=4;
  const api=audioFiles(cpu,heap,async(pc,[client,lo,hi,n,data,actual])=>{
    assert.equal(client,77);
    if(pc===SIZE) return BigInt(disk.length);
    if(pc===RESIZE){resize(lo); return 0;}
    assert.equal(hi,0);
    const count=Math.min(n,700);
    if(pc===READ) cpu.write(data,disk.subarray(lo,lo+count)); else put(lo,cpu.read(data,count));
    write32(cpu,actual,count); return 0;
  },io);
  const f=async(name,...args)=>api['_AudioFile'+name](i=>(args[i]??0)>>>0);
  const FORMAT=100, OUT=200, COUNT=204, DATA=0x1000, DESCRIPTIONS=0x20000;
  const asbd=({rate,format,flags,packetBytes,packetFrames,frameBytes,channels,bits})=>{
    view.setFloat64(FORMAT,rate,true); [tag(format),flags,packetBytes,packetFrames,frameBytes,channels,bits,0].forEach((v,i)=>write32(cpu,FORMAT+8+i*4,v));};
  return {b,cpu,view,f,live,open,disk:()=>disk,word:p=>read32(cpu,p),setWord:(p,v)=>write32(cpu,p,v),
    async create(type,format,flags=1){asbd(format); const status=await f('CreateWithURL',9,tag(type),FORMAT,flags,OUT); return status||read32(cpu,OUT);},
    async initialize(type,format){disk=new Uint8Array(); asbd(format); assert.equal(await f('InitializeWithCallbacks',77,READ,WRITE,SIZE,RESIZE,tag(type),FORMAT,0,OUT),0); return read32(cpu,OUT);},
    async bytes(file,start,data){cpu.write(DATA,data); write32(cpu,COUNT,data.length); return f('WriteBytes',file,0,start,0,COUNT,DATA);},
    async packets(file,start,data,count,sizes,frames){
      cpu.write(DATA,data); write32(cpu,COUNT,count); let at=0;
      sizes?.forEach((size,i)=>{view.setBigInt64(DESCRIPTIONS+i*16,BigInt(at),true); write32(cpu,DESCRIPTIONS+i*16+8,frames?.[i]??0); write32(cpu,DESCRIPTIONS+i*16+12,size); at+=size;});
      return f('WritePackets',file,0,data.length,sizes?DESCRIPTIONS:0,start,0,COUNT,DATA);},
    async property(file,name){write32(cpu,COUNT,4096); await f('GetPropertyInfo',file,tag(name),COUNT,0); const s=await f('GetProperty',file,tag(name),COUNT,DATA); return s||cpu.read(DATA,read32(cpu,COUNT));},
    set(file,name,value){cpu.write(DATA,value); return f('SetProperty',file,tag(name),value.length,DATA);},
    chunk(file,name,index,value){cpu.write(DATA,value); return f('SetUserData',file,tag(name),index,value.length,DATA);},
    async getChunk(file,name,index){write32(cpu,COUNT,4096); const s=await f('GetUserData',file,tag(name),index,COUNT,DATA); return s||cpu.read(DATA,read32(cpu,COUNT));},
    inspect:()=>inspectAudioFile(async(at,n)=>{assert.ok(at+n<=disk.length); return disk.slice(at,at+n);},disk.length)};
}
const number=bytes=>Number(new DataView(bytes.buffer,bytes.byteOffset).getBigInt64(0,true));

const FORMATS=[['caff',LINEAR16],['WAVE',LINEAR16],['WAVE',{...LINEAR16,flags:8,packetBytes:1,frameBytes:1,channels:1,bits:8}],
  ['WAVE',{...LINEAR16,flags:9,packetBytes:8,frameBytes:8,bits:32}],['AIFF',{...LINEAR16,flags:14}],['AIFC',LINEAR16],
  ['AIFC',{...LINEAR16,flags:11,packetBytes:8,frameBytes:8,bits:32}],['caff',{...LINEAR16,rate:22050.5,flags:11,packetBytes:16,frameBytes:16,bits:64}],
  ['AIFC',{...LINEAR16,format:'ima4',flags:0,packetBytes:68,packetFrames:64,frameBytes:0,bits:0}]];
for(const [type,format] of FORMATS)
  test(`a new ${type} file of ${format.bits}-bit ${format.format} (flags ${format.flags}) reads back`,async()=>{
    const x=fixture(), file=await x.create(type,format), data=ramp(format.packetBytes*50);
    const half=format.packetBytes*20;
    assert.equal(await x.packets(file,0,data.subarray(0,half),20),0); assert.equal(x.word(204),20);
    assert.equal(await x.bytes(file,half,data.subarray(half)),0); assert.equal(x.word(204),data.length-half);
    assert.equal(number(await x.property(file,'pcnt')),50);
    assert.equal(await x.f('Close',file),0); assert.equal(x.open.size,0); assert.equal(x.live.size,0);
    const read=await x.inspect(), v=new DataView(read.props.get(tag('dfmt')).buffer);
    assert.equal(read.count,50); assert.deepEqual(await read.read(read.dataAt,read.dataSize),data);
    assert.deepEqual([v.getFloat64(0,true),...[8,12,16,20,24,28,32].map(at=>v.getUint32(at,true))],
      [format.rate,tag(format.format),format.flags,format.packetBytes,format.packetFrames,format.frameBytes,format.channels,format.bits]);
    assert.equal(read.props.get(tag('ffmt')).join(),[...new Uint8Array(new Uint32Array([tag(type)]).buffer)].join());
  });

test('a WAV has the canonical 44-byte header, and odd sound data is padded',async()=>{
  const x=fixture(), file=await x.create('WAVE',{...LINEAR16,flags:8,packetBytes:1,frameBytes:1,channels:1,bits:8});
  assert.equal(x.disk().length,44,'an empty file is already valid');
  await x.bytes(file,0,Uint8Array.of(1,2,3)); await x.f('Close',file);
  const d=x.disk(), v=new DataView(d.buffer);
  assert.equal(d.length,48); assert.equal(v.getUint32(4,true),40); assert.equal(v.getUint32(40,true),3);
  assert.equal(v.getUint32(28,true),44100); assert.deepEqual([...d.subarray(44)],[1,2,3,0]);
});

test('written sound data can be overwritten and read before the file is closed',async()=>{
  const x=fixture(), file=await x.create('caff',LINEAR16);
  await x.bytes(file,0,ramp(400)); await x.packets(file,10,new Uint8Array(8).fill(9),2);
  assert.equal(await x.bytes(file,404,ramp(4)),-40,'no holes');
  assert.equal(x.word(204),0);
  x.setWord(204,16); assert.equal(await x.f('ReadBytes',file,0,36,0,204,0x3000),0);
  assert.deepEqual([...x.b.subarray(0x3000,0x3010)],[...ramp(400).subarray(36,40),...Array(8).fill(9),...ramp(400).subarray(48,52)]);
  assert.equal(number(await x.property(file,'bcnt')),400);
});

test('packets of varying size get a packet table, which optimizing moves in front of the data',async()=>{
  const x=fixture(), file=await x.create('caff',{...LINEAR16,format:'aac ',flags:0,packetBytes:0,packetFrames:1024,frameBytes:0,bits:0});
  const sizes=[5,200,130,1], data=ramp(336), cookie=Uint8Array.of(4,5,6);
  assert.equal(await x.set(file,'mgic',cookie),0);
  assert.equal(await x.packets(file,0,data.subarray(0,205),2,sizes.slice(0,2)),0);
  assert.equal(await x.packets(file,1,data.subarray(0,5),1,[5]),tag('pck?'),'only appending is possible');
  assert.equal(await x.packets(file,2,data.subarray(205),2,sizes.slice(2)),0);
  assert.equal(await x.packets(file,4,data,1),-50,'descriptions are needed');
  assert.equal(await x.bytes(file,336,data),tag('op??'));
  const info=new Uint8Array(16); new DataView(info.buffer).setInt32(8,100,true); new DataView(info.buffer).setInt32(12,24,true);
  assert.equal(await x.set(file,'pnfo',info),0);
  const check=async first=>{
    const read=await x.inspect(); assert.deepEqual([...read.offsets],[0,5,205,335,336]);
    assert.deepEqual(await read.read(read.dataAt,336),data); assert.deepEqual(read.props.get(tag('mgic')),cookie);
    const pnfo=new DataView(read.props.get(tag('pnfo')).buffer);
    assert.deepEqual([Number(pnfo.getBigInt64(0,true)),pnfo.getInt32(8,true),pnfo.getInt32(12,true)],[4096-124,100,24]);
    const at=name=>Buffer.from(x.disk()).indexOf(name); assert.equal(at('pakt')<at('data'),first);
  };
  assert.equal(await x.f('Optimize',file),0); await check(true);
  assert.equal(await x.packets(file,4,data.subarray(0,9),1,[9]),0); assert.equal(await x.f('Close',file),0);
  assert.equal((await x.inspect()).count,5);
  const y=fixture(), again=await y.create('caff',{...LINEAR16,format:'aac ',flags:0,packetBytes:0,packetFrames:0,frameBytes:0,bits:0});
  assert.equal(await y.packets(again,0,data.subarray(0,205),2,[5,200],[1024,300]),0); assert.equal(await y.f('Close',again),0);
  const read=await y.inspect(); assert.deepEqual([...read.frames],[1024,300]);
});

test('user data chunks are kept in order, block appending until optimized, and survive reopening',async()=>{
  for(const [type,name] of [['caff','info'],['WAVE','LIST'],['AIFF','NAME']]){
    const x=fixture(), file=await x.create(type,{...LINEAR16,flags:type==='AIFF'?14:12}), data=ramp(5000);
    assert.equal(await x.chunk(file,name,0,ramp(3)),0); await x.bytes(file,0,data);
    assert.equal(await x.chunk(file,name,1,ramp(7,1)),0);
    assert.equal(await x.bytes(file,5000,data),tag('optm')); assert.equal((await x.property(file,'optm'))[0],0);
    assert.equal(await x.f('Optimize',file),0); assert.equal((await x.property(file,'optm'))[0],1);
    assert.equal(await x.bytes(file,5000,data),0);
    assert.equal(await x.f('CountUserData',file,tag(name),204),0); assert.equal(x.word(204),2);
    assert.equal(await x.chunk(file,name,0,ramp(90,2)),0,'a longer chunk moves the sound data');
    assert.deepEqual(await x.getChunk(file,name,1),ramp(7,1));
    assert.equal(await x.f('GetUserDataSize',file,tag(name),0,204),0); assert.equal(x.word(204),90);
    assert.equal(await x.f('RemoveUserData',file,tag(name),5),tag('chk?'));
    assert.equal(await x.chunk(file,'data',0,ramp(1)),tag('op??'));
    assert.equal(await x.f('Close',file),0);
    const read=await x.inspect();
    assert.deepEqual(await read.read(read.dataAt,read.dataSize),Uint8Array.from([...data,...data]));
    assert.equal(read.chunks.count(tag(name)),2); assert.deepEqual(await read.chunks.read(tag(name),0),ramp(90,2));
    const y=fixture(x.disk()); y.setWord(200,0);
    const z=await y.initialize(type,{...LINEAR16,flags:type==='AIFF'?14:12}); await y.chunk(z,name,0,ramp(6)); await y.bytes(z,0,data);
    assert.equal(await y.f('RemoveUserData',z,tag(name),0),0); assert.equal(await y.f('Close',z),0);
    const plain=await y.inspect(); assert.equal(plain.chunks.count(tag(name)),0);
    assert.deepEqual(await plain.read(plain.dataAt,plain.dataSize),data,'callback files work alike'); assert.equal(y.live.size,0);
  }
});

test('creation refuses existing files, other file types and formats the type cannot hold',async()=>{
  const x=fixture(new Uint8Array(3));
  assert.equal(await x.create('caff',LINEAR16,0),tag('prm?')); assert.equal(x.disk().length,3);
  assert.equal(await x.create('MPG3',LINEAR16),tag('typ?')); assert.equal(await x.create('AIFF',LINEAR16),tag('fmt?'));
  assert.equal(await x.create('WAVE',{...LINEAR16,flags:14}),tag('fmt?')); assert.equal(await x.create('WAVE',{...LINEAR16,format:'aac '}),tag('fmt?'));
  assert.equal(x.disk().length,3,'a refused format does not erase the file');
  const file=await x.create('caff',LINEAR16);
  assert.equal(await x.set(file,'zzzz',ramp(4)),tag('pty?')); assert.equal(await x.set(file,'dfmt',ramp(40)),tag('op??'));
  await x.set(file,'dszu',Uint8Array.of(0,0,0,0)); await x.bytes(file,0,ramp(40));
  assert.equal((await x.inspect()).count,10,'sizes are written at once when they are not deferred');
  assert.equal(await x.bytes(99,0,ramp(4)),-38);
});
