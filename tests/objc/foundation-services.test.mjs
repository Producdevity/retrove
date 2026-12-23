import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';
const withFiles=(cpu,heap)=>{const errno=heap.zero(4),ipa={bundlePath:'Payload/Test.app',info:{CFBundleIdentifier:'com.test.fixture'},has:()=>false,entries:new Map()};return {sys:{funcs:{...fileImports(cpu,ipa,heap,() => errno,()=>{},memoryStorage()),___error:()=>errno}}};};
const setup=async (t,options)=>{const x=await fixture(t,undefined,undefined,options);return {x,...guestValues(x)};};
const words=value=>{const view=new DataView(new ArrayBuffer(8));view.setFloat64(0,value,true);return [view.getUint32(0,true),view.getUint32(4,true)];};
test('streams write a file and read it back until the end',async t=>{
 const {x,str,bytes}=await setup(t,withFiles),open=async(cls,selector,...args)=>{const stream=await x.send(x.cls(cls),selector,...args);await x.send(stream,'open');return stream;};
 const file=await str('/Documents/stream.bin');
 const output=await open('NSOutputStream','outputStreamToFileAtPath:append:',file,0);assert.equal(await x.send(output,'streamStatus'),2);assert.equal(await x.send(output,'write:maxLength:',x.heap.string('hello'),5),5);await x.send(output,'close');
 const more=await open('NSOutputStream','outputStreamToFileAtPath:append:',file,1);await x.send(more,'write:maxLength:',x.heap.string('!'),1);await x.send(more,'close');
 const input=await open('NSInputStream','inputStreamWithFileAtPath:',file),buffer=x.heap.zero(16);assert.equal(await x.send(input,'read:maxLength:',buffer,16),6);assert.equal(Buffer.from(bytes(buffer,6)).toString(),'hello!');
 assert.equal(await x.send(input,'read:maxLength:',buffer,16),0);assert.equal(await x.send(input,'streamStatus'),5);await x.send(input,'close');
 const missing=await open('NSInputStream','inputStreamWithFileAtPath:',await str('/Documents/missing'));assert.equal(await x.send(missing,'streamStatus'),7);assert.equal(await x.send(await x.send(missing,'streamError'),'code'),2);
 const manager=await x.send(x.cls('NSFileManager'),'defaultManager'),moved=await str('/Documents/moved.bin'),error=x.heap.zero(4);
 assert.equal(await x.send(manager,'moveItemAtPath:toPath:error:',file,moved,error),1);assert.equal(await x.send(manager,'fileExistsAtPath:',file),0);assert.equal(await x.send(manager,'fileExistsAtPath:',moved),1);
 assert.equal(await x.send(manager,'moveItemAtPath:toPath:error:',moved,moved,error),0);assert.equal(await x.send(x.read(error),'code'),516);assert.equal(await x.send(manager,'moveItemAtPath:toPath:error:',file,file,error),0);assert.equal(await x.send(x.read(error),'code'),2);
 const url=await x.send(x.cls('NSURL'),'fileURLWithPath:',moved),encoding=x.heap.zero(4);assert.ok(await x.send(x.cls('NSString'),'stringWithContentsOfURL:usedEncoding:error:',url,encoding,error));assert.equal(x.read(encoding),4);
});
test('values box any encoded type and mutable data replaces ranges',async t=>{
 const {x,bytes}=await setup(t),source=x.heap.string('abcdefgh'),encoding=x.heap.string('{Pair=cs}'),value=await x.send(x.cls('NSValue'),'valueWithBytes:objCType:',source,encoding),out=x.heap.zero(8);
 await x.send(value,'getValue:',out);assert.equal(Buffer.from(bytes(out,8)).toString(),'abcd\0\0\0\0');
 const data=await x.send(x.cls('NSMutableData'),'dataWithBytes:length:',source,8);await x.send(data,'replaceBytesInRange:withBytes:length:',2,3,x.heap.string('XY'),2);
 await x.send(data,'increaseLengthBy:',1);assert.equal(await x.send(data,'length'),8);assert.equal(Buffer.from(bytes(await x.send(data,'bytes'),8)).toString(),'abXYfgh\0');
});
test('URLs resolve against a base and expose their resource specifier',async t=>{
 const {x,str,text}=await setup(t),base=await x.send(x.cls('NSURL'),'URLWithString:',await str('http://example.com/a/b?q=1')),url=await x.send(x.cls('NSURL'),'URLWithString:relativeToURL:',await str('c'),base);
 assert.equal(await text(await x.send(url,'absoluteString')),'http://example.com/a/c');assert.equal(await text(await x.send(base,'resourceSpecifier')),'//example.com/a/b?q=1');assert.equal(await text(await x.send(url,'relativePath')),'/a/c');
});
test('timers honour a fire date and the run loop reports the next one',async t=>{
 const {x}=await setup(t),date=await x.send(x.cls('NSDate'),'dateWithTimeIntervalSinceNow:',...words(60)),loop=await x.send(x.cls('NSRunLoop'),'currentRunLoop'),target=await x.send(x.cls('NSObject'),'new');
 const timer=await x.send(await x.send(x.cls('NSTimer'),'alloc'),'initWithFireDate:interval:target:selector:userInfo:repeats:',date,...words(5),target,x.heap.string('description'),0,1);
 await x.send(loop,'addTimer:forMode:',timer,0);const limit=await x.send(loop,'limitDateForMode:',0),bits=await x.send(limit,'timeIntervalSinceNow');
 const view=new DataView(new ArrayBuffer(8));view.setBigUint64(0,bits,true);assert.ok(Math.abs(view.getFloat64(0,true)-60)<1);await x.send(timer,'invalidate');await x.send(timer,'release');
});
test('credentials, protection spaces, cookies and thread dictionaries keep their values',async t=>{
 const {x,str,text}=await setup(t),credential=await x.send(x.cls('NSURLCredential'),'credentialWithUser:password:persistence:',await str('me'),await str('pw'),1);
 const space=async port=>x.send(await x.send(x.cls('NSURLProtectionSpace'),'alloc'),'initWithHost:port:protocol:realm:authenticationMethod:',await str('h'),port,await str('http'),0,0),storage=await x.send(x.cls('NSURLCredentialStorage'),'sharedCredentialStorage');
 const first=await space(80),same=await space(80),other=await space(81);await x.send(storage,'setDefaultCredential:forProtectionSpace:',credential,first);
 assert.equal(await x.send(storage,'defaultCredentialForProtectionSpace:',same),credential);assert.equal(await x.send(storage,'defaultCredentialForProtectionSpace:',other),0);assert.equal(await text(await x.send(first,'authenticationMethod')),'NSURLAuthenticationMethodDefault');
 await x.send(storage,'removeCredential:forProtectionSpace:',credential,same);assert.equal(await x.send(storage,'defaultCredentialForProtectionSpace:',first),0);
 const headers=await x.send(x.cls('NSMutableDictionary'),'dictionary');await x.send(headers,'setObject:forKey:',await str('a=1; Path=/x; Expires=Wed, 09 Jun 2100 10:18:14 GMT, b=2; Secure'),await str('Set-Cookie'));
 const cookies=await x.send(x.cls('NSHTTPCookie'),'cookiesWithResponseHeaderFields:forURL:',headers,await x.send(x.cls('NSURL'),'URLWithString:',await str('http://example.com/')));assert.equal(await x.send(cookies,'count'),2);
 const [a,b]=[await x.send(cookies,'objectAtIndex:',0),await x.send(cookies,'objectAtIndex:',1)];assert.equal(await text(await x.send(a,'path')),'/x');assert.ok(await x.send(a,'expiresDate'));assert.equal(await x.send(b,'isSecure'),1);assert.equal(await x.send(b,'isSessionOnly'),1);
 const thread=await x.send(x.cls('NSThread'),'currentThread'),dictionary=await x.send(thread,'threadDictionary');assert.ok(dictionary);assert.equal(await x.send(thread,'threadDictionary'),dictionary);
});
test('file URLs mark existing folders, so relative addresses resolve inside them',async t=>{
 const {x,str,text}=await setup(t,withFiles),url=async path=>x.send(x.cls('NSURL'),'fileURLWithPath:',await str(path));
 const folder=await url('/Documents'),missing=await url('/Documents/none');
 assert.equal(await text(await x.send(folder,'absoluteString')),'file:///Documents/');
 assert.equal(await text(await x.send(folder,'path')),'/Documents');
 assert.equal(await text(await x.send(missing,'absoluteString')),'file:///Documents/none');
 const relative=await x.send(x.cls('NSURL'),'URLWithString:relativeToURL:',await str('a.png'),folder);
 assert.equal(await text(await x.send(relative,'path')),'/Documents/a.png');
});
