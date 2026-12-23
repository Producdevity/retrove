import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {networkImports} from '../src/runtime/ios/libc/network.ts';
import {darwinSystem} from '../src/runtime/ios/libc/darwin-system.ts';
import {read32,write32,readString} from '../src/runtime/memory/guest-memory.ts';

function memory() {
  const bytes=new Uint8Array(65536);
  const cpu={read:(p,n)=>bytes.slice(p,p+n),write:(p,b)=>bytes.set(b,p),mappedBytes:65536};
  let next=256;
  const heap={alloc:n=>{const p=next;next+=Math.ceil(n/4)*4;return p;},zero:n=>heap.alloc(n),free:()=>{},
    string:s=>{const b=new TextEncoder().encode(s+'\0'),p=heap.alloc(b.length);cpu.write(p,b);return p;}};
  return {cpu,heap};
}
const args=(...words)=>i=>words[i]??0;
const AF_INET=2,AF_INET6=30,SOL_SOCKET=0xffff,SO_TYPE=0x1008,SO_ERROR=0x1007,SO_REUSEADDR=4,SO_ACCEPTCONN=2,IPPROTO_TCP=6,TCP_NODELAY=1;
const ENOPROTOOPT=42,EAFNOSUPPORT=47,ENOTCONN=57,EISCONN=56,ENETUNREACH=51,EINVAL=22,EAGAIN=35;

function sockets() {
  const {cpu,heap}=memory(),states=new Map(),errno=heap.zero(4);
  const table={get:fd=>states.get(fd),exists:fd=>states.has(fd),
    setNonblocking:(fd,value)=>{states.get(fd).nonblocking=value;},
    install:device=>{const fd=3+states.size;states.set(fd,{device});return fd;}};
  const f=networkImports(cpu,heap,() => errno,table);
  const address=(ip,port)=>{const p=heap.zero(16);cpu.write(p,Uint8Array.of(16,2,port>>8,port&255,...ip));return p;};
  return {cpu,heap,errno,f,states,address};
}

test('inet_pton parses IPv4 and IPv6 text and rejects other families',()=>{
  const {cpu,heap,errno,f}=sockets(),out=heap.zero(16);
  assert.equal(f._inet_pton(args(AF_INET,heap.string('192.168.1.20'),out)),1);
  assert.deepEqual([...cpu.read(out,4)],[192,168,1,20]);
  assert.equal(f._inet_pton(args(AF_INET,heap.string('192.168.1'),out)),0);
  assert.equal(f._inet_pton(args(AF_INET6,heap.string('fe80::1'),out)),1);
  assert.deepEqual([...cpu.read(out,16)],[0xfe,0x80,0,0,0,0,0,0,0,0,0,0,0,0,0,1]);
  assert.equal(f._inet_pton(args(AF_INET6,heap.string('fe80:::1'),out)),0);
  assert.equal(f._inet_pton(args(99,heap.string('1.2.3.4'),out)),-1);
  assert.equal(read32(cpu,errno),EAFNOSUPPORT);
});

test('getdomainname reports the empty domain and respects the buffer size',()=>{
  const {cpu,heap}=memory(),errno=heap.zero(4),f=darwinSystem(cpu,heap,() => errno);
  const buffer=heap.zero(8);cpu.write(buffer,Uint8Array.of(7,7,7));
  assert.equal(f._getdomainname(args(buffer,8)),0);assert.equal(readString(cpu,buffer),'');
  assert.equal(f._getdomainname(args(buffer,0)),-1);assert.equal(read32(cpu,errno),63);
  assert.equal(f._getdomainname(args(0,8)),-1);assert.equal(read32(cpu,errno),14);
});

test('getsockopt returns what setsockopt stored plus the socket type and error state',()=>{
  const {cpu,heap,errno,f,address}=sockets(),tcp=f._socket(args(AF_INET,1,0)),udp=f._socket(args(AF_INET,2,0));
  const value=heap.zero(4),length=heap.zero(4),get=(fd,level,name)=>{write32(cpu,length,4);return f._getsockopt(args(fd,level,name,value,length));};
  assert.equal(get(tcp,SOL_SOCKET,SO_TYPE),0);assert.equal(read32(cpu,value),1);assert.equal(read32(cpu,length),4);
  assert.equal(get(udp,SOL_SOCKET,SO_TYPE),0);assert.equal(read32(cpu,value),2);
  write32(cpu,value,9);assert.equal(get(tcp,SOL_SOCKET,SO_ERROR),0);assert.equal(read32(cpu,value),0);
  assert.equal(get(tcp,SOL_SOCKET,SO_REUSEADDR),0);assert.equal(read32(cpu,value),0);
  const one=heap.zero(4);write32(cpu,one,1);
  assert.equal(f._setsockopt(args(tcp,SOL_SOCKET,SO_REUSEADDR,one,4)),0);
  assert.equal(get(tcp,SOL_SOCKET,SO_REUSEADDR),0);assert.equal(read32(cpu,value),1);
  assert.equal(f._setsockopt(args(tcp,IPPROTO_TCP,TCP_NODELAY,one,4)),0);
  assert.equal(get(tcp,IPPROTO_TCP,TCP_NODELAY),0);assert.equal(read32(cpu,value),1);
  assert.equal(get(udp,IPPROTO_TCP,TCP_NODELAY),-1);assert.equal(read32(cpu,errno),ENOPROTOOPT);
  assert.equal(get(tcp,SOL_SOCKET,0x1001),-1);assert.equal(read32(cpu,errno),ENOPROTOOPT);
  assert.equal(get(tcp,SOL_SOCKET,SO_ACCEPTCONN),0);assert.equal(read32(cpu,value),0);
  f._bind(args(tcp,address([127,0,0,1],23001),16));f._listen(args(tcp,4));
  assert.equal(get(tcp,SOL_SOCKET,SO_ACCEPTCONN),0);assert.equal(read32(cpu,value),1);
  write32(cpu,length,2);write32(cpu,value,0);assert.equal(f._getsockopt(args(tcp,SOL_SOCKET,SO_TYPE,value,length)),0);
  assert.equal(read32(cpu,length),2);
  assert.equal(f._getsockopt(args(tcp,SOL_SOCKET,SO_TYPE,0,length)),-1);assert.equal(read32(cpu,errno),14);
  assert.equal(f._getsockopt(args(99,SOL_SOCKET,SO_TYPE,value,length)),-1);assert.equal(read32(cpu,errno),9);
});

test('sendto and recvfrom exchange datagrams and report the sender',()=>{
  const {cpu,heap,errno,f,address}=sockets();
  const server=f._socket(args(AF_INET,2,0)),client=f._socket(args(AF_INET,2,0));
  assert.equal(f._bind(args(server,address([127,0,0,1],23002),16)),0);
  const message=heap.string('ping'),to=address([127,0,0,1],23002);
  assert.equal(f._sendto(args(client,message,4,0,to,16)),4);
  const buffer=heap.zero(16),from=heap.zero(16),size=heap.zero(4);write32(cpu,size,16);
  assert.equal(f._recvfrom(args(server,buffer,16,0,from,size)),4);
  assert.equal(readString(cpu,buffer),'ping');
  assert.equal(read32(cpu,size),16);
  const sender=cpu.read(from,8);
  assert.deepEqual([sender[0],sender[1],sender[4],sender[5],sender[6],sender[7]],[16,2,127,0,0,1]);
  const reply=heap.string('pong'),port=sender[2]*256+sender[3];
  assert.ok(port>=49152);
  assert.equal(f._sendto(args(server,reply,4,0,from,16)),4);
  assert.equal(f._recvfrom(args(client,buffer,16,0,0,0)),4);assert.equal(readString(cpu,buffer),'pong');
  assert.equal(f._sendto(args(client,message,4,0,address([8,8,8,8],53),16)),-1);assert.equal(read32(cpu,errno),ENETUNREACH);
  assert.equal(f._sendto(args(client,message,4,0,to,4)),-1);assert.equal(read32(cpu,errno),EINVAL);
});

test('sendto without a destination behaves like send, and recvfrom like recv',()=>{
  const {cpu,heap,errno,f,states,address}=sockets();
  const udp=f._socket(args(AF_INET,2,0)),message=heap.string('x'),buffer=heap.zero(4);
  assert.equal(f._sendto(args(udp,message,1,0,0,0)),f._send(args(udp,message,1,0)));
  const unconnected=f._socket(args(AF_INET,1,0));
  assert.equal(f._sendto(args(unconnected,message,1,0,0,0)),-1);assert.equal(read32(cpu,errno),ENOTCONN);
  assert.equal(f._sendto(args(unconnected,message,1,0,address([127,0,0,1],9),16)),-1);assert.equal(read32(cpu,errno),ENOTCONN);
  assert.equal(f._recvfrom(args(unconnected,buffer,4,0,0,0)),-1);assert.equal(read32(cpu,errno),ENOTCONN);
  const bound=f._socket(args(AF_INET,2,0));f._bind(args(bound,address([127,0,0,1],23003),16));
  states.get(bound).nonblocking=true;
  assert.equal(f._recvfrom(args(bound,buffer,4,0,0,0)),-1);assert.equal(read32(cpu,errno),EAGAIN);
  f._connect(args(udp,address([127,0,0,1],23003),16));
  assert.equal(f._sendto(args(udp,message,1,0,address([127,0,0,1],23003),16)),-1);assert.equal(read32(cpu,errno),EISCONN);
});

test('recvfrom on a stream reports the peer and a blocked read completes later',()=>{
  const {cpu,heap,f,address}=sockets();
  const listen=f._socket(args(AF_INET,1,0)),client=f._socket(args(AF_INET,1,0));
  f._bind(args(listen,address([127,0,0,1],23004),16));f._listen(args(listen,4));
  assert.equal(f._connect(args(client,address([127,0,0,1],23004),16)),0);
  const server=f._accept(args(listen,0,0));
  const buffer=heap.zero(8),from=heap.zero(16),size=heap.zero(4);write32(cpu,size,16);
  const pending=f._recvfrom(args(server,buffer,8,0,from,size));
  assert.equal(typeof pending,'object');assert.equal(pending.wait(),undefined);
  assert.equal(f._send(args(client,heap.string('hey'),3,0)),3);
  assert.equal(pending.wait(),3);assert.equal(readString(cpu,buffer),'hey');
  assert.deepEqual([...cpu.read(from,8)].slice(0,2),[16,2]);assert.deepEqual([...cpu.read(from+4,4)],[127,0,0,1]);
});

test('poll reports readable, writable and unknown descriptors',()=>{
  const {cpu,heap,f,address}=sockets(),listen=f._socket(args(AF_INET,1,0)),client=f._socket(args(AF_INET,1,0)),at=address([127,0,0,1],0x5ac2);
  f._bind(args(listen,at,16));f._listen(args(listen,5));f._connect(args(client,at,16));
  const accepted=f._accept(args(listen,0,0)),fd=typeof accepted==='number'?accepted:accepted.wait();
  const set=heap.zero(24),IN=1,OUT=4,NVAL=0x20;
  const poll=(timeout,...entries)=>{
    entries.forEach(([descriptor,events],i)=>{write32(cpu,set+8*i,descriptor);write32(cpu,set+8*i+4,events);});
    return f._poll(args(set,entries.length,timeout));
  };
  const returned=i=>read32(cpu,set+8*i+4)>>>16;
  assert.equal(poll(0,[fd,IN]),0);assert.equal(returned(0),0);
  assert.equal(poll(0,[fd,IN|OUT],[99,IN],[-1>>>0,IN]),2);
  assert.deepEqual([returned(0),returned(1),returned(2)],[OUT,NVAL,0]);
  const waiting=poll(-1>>>0,[fd,IN]);assert.equal(waiting.wait(),undefined);
  assert.equal(f._send(args(client,heap.string('hi'),2,0)),2);
  assert.equal(waiting.wait(),1);assert.equal(returned(0),IN);
});
