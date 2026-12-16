import {readString} from '../../src/runtime/memory/guest-memory.ts';
/** Conversions between JavaScript values and Foundation objects for a runtime fixture. */
export function guestValues(x){
 const str=value=>x.send(x.cls('NSString'),'stringWithUTF8String:',x.heap.string(value));
 const text=async pointer=>readString(x.cpu,await x.send(pointer,'UTF8String'));
 const bytes=(address,length)=>x.cpu.read(address,length);
 const array=async values=>{const result=await x.send(x.cls('NSMutableArray'),'array');for(const value of values)await x.send(result,'addObject:',value);return result;};
 const list=async pointer=>{const result=[];for(let i=0;i<await x.send(pointer,'count');i++)result.push(await x.send(pointer,'objectAtIndex:',i));return result;};
 const texts=async pointer=>Promise.all((await list(pointer)).map(text));
 const range=async(self,selector,...args)=>{const at=x.heap.zero(8);await x.f('_objc_msgSend_stret',at,self,x.sel(selector),...args);return [x.read(at),x.read(at+4)];};
 return {str,text,bytes,array,list,texts,range,number:value=>x.send(x.cls('NSNumber'),'numberWithInt:',value)};
}
