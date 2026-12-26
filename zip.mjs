export async function zip(files) {
  const encoder=new TextEncoder(), blocks=[], directory=[];
  let offset=0, directoryBytes=0;
  function record(size){const b=new Uint8Array(size),v=new DataView(b.buffer);return [b,(i,n)=>v.setUint16(i,n,true),(i,n)=>v.setUint32(i,n,true)];}
  for(const [name,blob] of files){
    const key=encoder.encode(name), data=new Uint8Array(await blob.arrayBuffer());
    let c=-1;
    for(const b of data){c^=b;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}
    const crc=~c;
    const [local,u16,u32]=record(30);
    u32(0,0x04034b50);u16(4,20);u16(12,33);u32(14,crc);u32(18,data.length);u32(22,data.length);u16(26,key.length);
    blocks.push(local,key,data);
    const [central,s,l]=record(46);
    l(0,0x02014b50);s(4,20);s(6,20);s(14,33);l(16,crc);l(20,data.length);l(24,data.length);s(28,key.length);l(42,offset);
    directory.push(central,key);directoryBytes+=46+key.length;offset+=30+key.length+data.length;
  }
  const [end,s,l]=record(22);
  l(0,0x06054b50);s(8,files.length);s(10,files.length);l(12,directoryBytes);l(16,offset);
  return new File([...blocks,...directory,end],'head-views.zip',{type:'application/zip'});
}
