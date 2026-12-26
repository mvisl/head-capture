const variants=[
  ['video/webm;codecs=vp8','webm'],
  ['video/mp4;codecs=avc1.42E01E','mp4'],
  ['video/mp4','mp4'],
  ['video/webm','webm']
];
const maxBytes=5*1024*1024;
const maxMs=24000;
export function startRecording(stream){
  if(typeof MediaRecorder!=='function' || !stream.getVideoTracks().length)return null;
  const videoOnly=new MediaStream(stream.getVideoTracks());
  for(const [mime,ext] of variants){
    if(!MediaRecorder.isTypeSupported?.(mime))continue;
    try{
      const recorder=new MediaRecorder(videoOnly,{mimeType:mime,videoBitsPerSecond:900000});
      const chunks=[], poses=[];
      let bytes=0,timer,discarded=false,ended=false;
      let resolve;
      const finished=new Promise(done=>{resolve=done;});
      const start=performance.now();
      function stop(){
        clearTimeout(timer);
        if(recorder.state!=='inactive')recorder.stop();
      }
      recorder.ondataavailable=({data})=>{
        if(discarded || !data.size)return;
        bytes+=data.size;
        if(bytes>maxBytes){discarded=true;chunks.length=0;stop();return;}
        chunks.push(data);
      };
      recorder.onerror=()=>{discarded=true;chunks.length=0;stop();};
      recorder.onstop=()=>{
        ended=true;clearTimeout(timer);
        const blob=!discarded && bytes>0?new Blob(chunks,{type:recorder.mimeType}):null;
        chunks.length=0;
        resolve(blob?{blob,file:`scan.${ext}`,poses}:null);
      };
      recorder.start(500);
      timer=setTimeout(stop,maxMs);
      return {
        sample(p,q){
          if(ended || recorder.state!=='recording' || discarded || poses.length>=240)return;
          const ms=Math.round(performance.now()-start);
          poses.push({ms,yaw:p.yaw,pitch:p.pitch,roll:p.roll,sharpness:q.sharpness,light:q.light});
        },
        offset(){return !ended && recorder.state==='recording' && !discarded?Math.round(performance.now()-start):null;},
        async finish(){
          stop();
          let timeout;
          try{return await Promise.race([finished,new Promise(done=>{timeout=setTimeout(()=>{this.discard();done(null);},1200);})]);}
          finally{clearTimeout(timeout);}
        },
        discard(){discarded=true;chunks.length=poses.length=0;stop();}
      };
    }catch{
      // An advertised format may still be unavailable on the device.
    }
  }
  return null;
}
