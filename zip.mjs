const table=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
  return n;
});
const yieldUI=()=>new Promise(resolve=>setTimeout(resolve,0));
export async function zip(files,{active=()=>true,progress=()=>{}}={}) {
  const encoder=new TextEncoder(), blocks=[], directory=[];
  let offset=0, directoryBytes=0, completed=0;
  if(files.reduce((bytes,[,file])=>bytes+file.size,0)>26*1024*1024)throw new Error("Archive too large");
  function record(size){const b=new Uint8Array(size),v=new DataView(b.buffer);return [b,(i,n)=>v.setUint16(i,n,true),(i,n)=>v.setUint32(i,n,true)];}
  for(const [name,blob] of files){
    const key=encoder.encode(name);
    let c=-1;
    for(let i=0;i<blob.size;i+=256*1024){
      if(!active())throw new DOMException('Cancelled','AbortError');
      const chunk=new Uint8Array(await blob.slice(i,i+256*1024).arrayBuffer());
      for(const b of chunk)c=(c>>>8)^table[(c^b)&255];
      await yieldUI();
    }
    progress(++completed,files.length);
    const crc=~c;
    const [local,u16,u32]=record(30);
    u32(0,0x04034b50);u16(4,20);u16(12,33);u32(14,crc);u32(18,blob.size);u32(22,blob.size);u16(26,key.length);
    blocks.push(local,key,blob);
    const [central,s,l]=record(46);
    l(0,0x02014b50);s(4,20);s(6,20);s(14,33);l(16,crc);l(20,blob.size);l(24,blob.size);s(28,key.length);l(42,offset);
    directory.push(central,key);directoryBytes+=46+key.length;offset+=30+key.length+blob.size;
  }
  const [end,s,l]=record(22);
  l(0,0x06054b50);s(8,files.length);s(10,files.length);l(12,directoryBytes);l(16,offset);
  return new File([...blocks,...directory,end],'head-views.zip',{type:'application/zip'});
}
