import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {audioFileStreams} from '../src/runtime/audio/files/stream/imports.ts';
import {inspectAudioFile,tag} from '../src/runtime/audio/files/audio-file.ts';
import {read32,write32} from '../src/runtime/memory/guest-memory.ts';

const ascii=s=>[...s].map(c=>c.charCodeAt(0));
const be32=n=>[n>>>24,n>>>16&255,n>>>8&255,n&255], be16=n=>[n>>8&255,n&255];
const le32=n=>be32(n).reverse(), le16=n=>be16(n).reverse();
const be64=n=>[...be32(Math.floor(n/2**32)),...be32(n%2**32>>>0)];
const double=n=>[...new Uint8Array(new Float64Array([n]).buffer)].reverse();
const ramp=n=>Array.from({length:n},(_,i)=>(i*7+3)&255);
const caf=(chunks)=>[...ascii('caff'),...be16(1),...be16(0),...chunks.flatMap(([name,body])=>[...ascii(name),...be64(body.length),...body])];
const cafDesc=(id,flags,packetBytes,frames,channels,bits)=>['desc',[...double(44100),...ascii(id),...be32(flags),...be32(packetBytes),...be32(frames),...be32(channels),...be32(bits)]];
const wav=pcm=>[...ascii('RIFF'),...le32(36+pcm.length),...ascii('WAVEfmt '),...le32(16),...le16(1),...le16(2),...le32(22050),...le32(88200),...le16(4),...le16(16),...ascii('data'),...le32(pcm.length),...pcm];
const RATE_44100=[0x40,0x0e,0xac,0x44,0,0,0,0,0,0];
const iff=(form,chunks)=>{const body=chunks.flatMap(([n,b])=>[...ascii(n),...be32(b.length),...b,...(b.length%2?[0]:[])]); return [...ascii('FORM'),...be32(body.length+4),...ascii(form),...body];};
/** An MPEG-1 layer III frame of 128 kbit/s at 44.1 kHz: 417 or, with padding, 418 bytes. */
const mp3Frame=(seed,padding=0)=>[0xff,0xfb,0x90|padding<<1,0,...Array.from({length:413+padding},(_,i)=>(seed+i)&127)];
const adtsFrame=(seed,size)=>{const n=size+7; return [0xff,0xf1,0x50,0x80|n>>11,n>>3&255,(n&7)<<5|0x1f,0xfc,...Array.from({length:size},(_,i)=>(seed+i)&127)];};

/** Opens a stream and collects what its callbacks report. */
function open(hint=0,onProperty) {
  const mem=new Uint8Array(1<<21), view=new DataView(mem.buffer), live=new Set(); let next=0x100000;
  const cpu={read:(p,n)=>mem.slice(p,p+n),write:(p,b)=>mem.set(b,p)};
  const heap={alloc:n=>{const p=next; next+=(n+31)&~15; live.add(p); return p;},free:p=>assert.ok(live.delete(p)),zero(){}};
  const properties=[], packets=[], calls=[];
  const LISTENER=0x10, PACKETS=0x20;
  const api=audioFileStreams(cpu,heap,async(pc,args)=>{
    if(pc===LISTENER){
      const [client,stream,id,flags]=args; assert.equal(client,77); assert.equal(read32(cpu,flags)&1,1);
      properties.push(id); await onProperty?.(id,s,stream); return 0;
    }
    const [client,bytes,count,data,descriptions]=args; assert.equal(client,77); calls.push({bytes,count,data,described:!!descriptions});
    if(!descriptions) packets.push(...mem.slice(data,data+bytes));
    else for(let i=0;i<count;i++){
      const at=descriptions+i*16, start=Number(view.getBigInt64(at,true)), size=view.getUint32(at+12,true);
      assert.ok(start+size<=bytes);
      packets.push([...mem.slice(data+start,data+start+size)]);
    }
    return 0;
  });
  const call=(name,...args)=>api['_AudioFileStream'+name](n=>(args[n]??0)>>>0);
  assert.equal(call('Open',77,LISTENER,PACKETS,hint,64),0);
  const id=read32(cpu,64);
  const s={mem,view,cpu,live,properties,packets,calls,call,id,
    parse(bytes,flags=0){mem.set(bytes,4096); return call('ParseBytes',id,bytes.length,4096,flags);},
    async feed(bytes,chunk){for(let at=0;at<bytes.length;at+=chunk) assert.equal(await s.parse(bytes.slice(at,at+chunk)),0,`at ${at}`);},
    get(name,size=64){write32(cpu,72,size); const status=call('GetProperty',id,tag(name),72,80); return status||mem.slice(80,80+read32(cpu,72));},
    word(name){const v=s.get(name); return typeof v==='number'?v:new DataView(v.buffer).getUint32(0,true);},
    wide(name){const v=s.get(name); return typeof v==='number'?v:Number(new DataView(v.buffer).getBigInt64(0,true));}};
  return s;
}

for(const chunk of [1,7,43,100,4096])
  test(`a WAV in chunks of ${chunk} bytes gives its properties, then every whole frame`,async()=>{
    const pcm=ramp(402), s=open(); // two bytes more than whole frames
    await s.feed([...wav(pcm),...ascii('LIST'),...le32(4),1,2,3,4],chunk);
    assert.deepEqual(s.packets,pcm.slice(0,400));
    assert.equal(s.properties.at(-1),tag('redy'));
    assert.deepEqual([s.word('redy'),s.word('ffmt'),s.wide('bcnt'),s.wide('pcnt'),s.wide('doff'),s.word('psze'),s.word('brat')],
      [1,tag('WAVE'),402,100,44,4,705600]);
    const format=s.get('dfmt'), v=new DataView(format.buffer);
    assert.deepEqual([v.getFloat64(0,true),v.getUint32(8,true),v.getUint32(28,true)],[22050,tag('lpcm'),2]);
    assert.ok(s.calls.every(c=>!c.described),'constant packets need no descriptions');
    assert.equal(s.live.size,0);
  });

test('AIFF and AIFF-C sound data is parsed with its byte order and compression',async()=>{
  const pcm=ramp(200), common=(frames,...rest)=>['COMM',[...be16(1),...be32(frames),...be16(16),...RATE_44100,...rest]];
  const plain=iff('AIFF',[common(100),['SSND',[...be32(0),...be32(0),...pcm]]]);
  const s=open(); await s.feed(plain,33);
  assert.deepEqual(s.packets,pcm);
  let v=new DataView(s.get('dfmt').buffer);
  assert.deepEqual([v.getFloat64(0,true),v.getUint32(12,true),v.getUint32(16,true)],[44100,14,2]);
  assert.equal(s.word('ffmt'),tag('AIFF'));
  const file=await inspectAudioFile(async(at,n)=>Uint8Array.from(plain.slice(at,at+n)),plain.length);
  assert.equal(file.count,100); assert.deepEqual([...await file.read(file.dataAt,4)],pcm.slice(0,4));

  const little=open(); await little.feed(iff('AIFC',[common(100,...ascii('sowt'),0,0),['SSND',[...be32(0),...be32(0),...pcm]]]),50);
  assert.equal(new DataView(little.get('dfmt').buffer).getUint32(12,true),12);
  const ima=open(); await ima.feed(iff('AIFC',[common(5,...ascii('ima4'),0,0),['SSND',[...be32(0),...be32(0),...ramp(170)]]]),50);
  v=new DataView(ima.get('dfmt').buffer);
  assert.deepEqual([v.getUint32(8,true),v.getUint32(16,true),v.getUint32(20,true)],[tag('ima4'),34,64]);
  assert.equal(ima.wide('pcnt'),5); assert.equal(ima.packets.length,170);
});

const VARIABLE=[5,200,1,130,64], cookie=[9,8,7];
const pakt=['pakt',[...be64(5),...be64(5000),...be32(20),...be32(100),...VARIABLE.flatMap(n=>n>127?[0x80|n>>7,n&127]:[n])]];
const sound=ramp(400);
const aacCaf=(order)=>caf(order==='late'?[cafDesc('aac ',0,0,1024,2,0),['data',[0,0,0,0,...sound]],pakt]
  :[cafDesc('aac ',0,0,1024,2,0),['kuki',cookie],pakt,['data',[0,0,0,0,...sound]]]);

for(const chunk of [1,60,9999])
  test(`a CAF with a packet table gives described packets in chunks of ${chunk}`,async()=>{
    const s=open(); await s.feed(aacCaf(),chunk);
    let at=0; assert.deepEqual(s.packets,VARIABLE.map(n=>sound.slice(at,at+=n)));
    assert.deepEqual([...s.get('mgic')],cookie);
    assert.deepEqual([s.wide('pcnt'),s.word('psze')],[5,200]);
    const info=new DataView(s.get('pnfo').buffer);
    assert.deepEqual([Number(info.getBigInt64(0,true)),info.getInt32(8,true),info.getInt32(12,true)],[5000,20,100]);
    assert.equal(new DataView(s.get('abpp').buffer).getFloat64(0,true),80);
  });

test('a CAF whose packet table follows its data is not optimized',async()=>{
  const s=open(); assert.equal(await s.parse(aacCaf('late')),tag('optm'));
  assert.equal(await s.parse([1,2,3]),tag('optm'));
  assert.equal(s.packets.length,0);
});

test('seeking uses the packet table, and a gap without a seek cannot be recovered',async()=>{
  const s=open(), file=aacCaf(), dataAt=file.length-400; await s.feed(file.slice(0,dataAt+100),64);
  assert.equal(s.packets.length,1); write32(s.cpu,60,99);
  assert.equal(s.call('Seek',s.id,3,0,48,60),0);
  assert.deepEqual([Number(s.view.getBigInt64(48,true)),read32(s.cpu,60)],[206,0]);
  s.packets.length=0;
  assert.equal(await s.parse(file.slice(dataAt+206),1),0);
  assert.deepEqual(s.packets,[sound.slice(206,336),sound.slice(336,400)]);
  assert.equal(await s.parse([0],1),tag('dsc!'));
  assert.equal(s.call('Seek',s.id,6,0,48,60),tag('pck?'));
  assert.equal(s.call('Seek',s.id,-1,-1,48,60),tag('pck?'));
  s.view.setBigInt64(88,3n,true);
  let out=new DataView(s.get('pkby',24).buffer); assert.equal(Number(out.getBigInt64(0,true)),206);
  s.view.setBigInt64(80,210n,true);
  out=new DataView(s.get('bypk',24).buffer); assert.deepEqual([Number(out.getBigInt64(8,true)),out.getUint32(16,true)],[3,4]);
  s.view.setBigInt64(80,2050n,true);
  out=new DataView(s.get('frpk',24).buffer); assert.deepEqual([Number(out.getBigInt64(8,true)),out.getUint32(16,true)],[2,2]);
});

const frames=Array.from({length:6},(_,i)=>mp3Frame(i*11,i%2));
const id3=[...ascii('ID3'),3,0,0,0,0,1,2,...Array(130).fill(0xff)];
for(const chunk of [1,100,417,5000])
  test(`MP3 frames behind an ID3 tag are found in chunks of ${chunk}`,async()=>{
    const s=open(); await s.feed([...id3,...frames.flat()],chunk);
    assert.deepEqual(s.packets,frames);
    assert.deepEqual([s.word('ffmt'),s.word('brat'),s.wide('doff')],[tag('MPG3'),128000,140]);
    const v=new DataView(s.get('dfmt').buffer);
    assert.deepEqual([v.getFloat64(0,true),v.getUint32(8,true),v.getUint32(20,true),v.getUint32(28,true)],[44100,tag('.mp3'),1152,2]);
    assert.equal(s.wide('bcnt'),tag('unk?'),'nothing in the stream says how long it is');
  });

test('MP3 parsing resynchronizes after a gap and estimates seeks',async()=>{
  const s=open(tag('MPG3')); await s.feed([1,2,3,...frames.slice(0,3).flat()],200);
  assert.equal(s.packets.length,3);
  assert.equal(await s.parse([...frames[3].slice(200),...frames[4],...frames[5],...frames[0]],1),0);
  assert.deepEqual(s.packets.slice(3),[frames[4],frames[5],frames[0]]);
  assert.equal(s.call('Seek',s.id,10,0,48,60),0);
  assert.equal(read32(s.cpu,60),1); assert.ok(Math.abs(Number(s.view.getBigInt64(48,true))-4175)<5);
});

test('a Xing frame tells the length of an MP3 and is not a packet',async()=>{
  const total=frames.flat().length, xing=mp3Frame(0); xing.splice(36,16,...ascii('Xing'),...be32(3),...be32(6),...be32(total+417));
  const s=open(); await s.feed([...xing,...frames.flat()],300);
  assert.deepEqual(s.packets,frames);
  assert.deepEqual([s.wide('pcnt'),s.wide('bcnt'),s.wide('doff')],[6,total,417]);
});

test('ADTS frames become AAC packets without their headers',async()=>{
  const bodies=[100,250,80,300].map((n,i)=>adtsFrame(i,n)); const s=open(); await s.feed(bodies.flat(),90);
  assert.deepEqual(s.packets,bodies.map(b=>b.slice(7)));
  const v=new DataView(s.get('dfmt').buffer);
  assert.deepEqual([s.word('ffmt'),v.getFloat64(0,true),v.getUint32(8,true),v.getUint32(20,true),v.getUint32(28,true)],[tag('adts'),44100,tag('aac '),1024,2]);
});

test('unknown data, sizes and properties are refused, and a listener may close the stream',async()=>{
  const s=open(); assert.equal(s.word('redy'),0); assert.equal(s.get('dfmt'),tag('more'));
  assert.equal(await s.parse(ascii('this is not audio')),tag('typ?'));
  const w=open(); await w.feed(wav(ramp(8)),100);
  assert.equal(w.get('dfmt',8),tag('!siz')); assert.equal(w.get('zzzz'),tag('pty?')); assert.equal(w.get('cmap'),tag('unk?'));
  assert.equal(w.call('SetProperty',w.id,tag('dfmt'),40,80),tag('nope'));
  assert.equal(w.call('GetPropertyInfo',w.id,tag('flst'),72,76),0); assert.equal(read32(w.cpu,72),44);
  const c=open(0,(id,stream,handle)=>{if(id===tag('redy')) stream.call('Close',handle);});
  assert.equal(await c.parse(wav(ramp(8))),0); assert.equal(c.packets.length,0);
  assert.equal(await c.parse([1]),-50); assert.equal(c.live.size,0);
});
