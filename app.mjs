import {views,pose,quality,verdict,hold} from './logic.mjs';
import {zip} from './zip.mjs';
const $=id=>document.getElementById(id), video=$('video'), agree=$('agree');
const samples=[], shots=[], urls=[], segments=[];
let pendingStill, stillURL, stillSelection=0, preparing=false;
let generation=0, stream, detector, archive, index=0, lastVideo=-1, lastCheck=0, interval=125;
const input=document.createElement('canvas'), inputCtx=input.getContext('2d');
const probe=document.createElement('canvas');probe.width=probe.height=96;
const ctx=probe.getContext('2d',{willReadFrequently:true});
for(let i=0;i<views.length;i++){
  const c=document.createElementNS('http://www.w3.org/2000/svg','circle');
  for(const [k,v] of Object.entries({cx:50,cy:50,r:47,pathLength:100,'stroke-dasharray':'11 89','stroke-dashoffset':-100*i/views.length,transform:'rotate(-90 50 50)'})) c.setAttribute(k,v);
  $('ring').append(c);segments.push(c);
}
function stop(){
  stream?.getTracks().forEach(t=>t.stop());stream=undefined;video.srcObject=null;
  detector?.close();detector=undefined;
}
function clear(message=''){
  generation++;stop();clearStill();
  for(const url of urls.splice(0)) URL.revokeObjectURL(url);
  shots.length=samples.length=0;archive=undefined;index=0;
  $('photos').replaceChildren();$('download').removeAttribute('href');
  for(const c of segments)c.classList.remove('ok');
  for(const id of ['capture','manualCapture','review','cancel','switchManual'])$(id).hidden=true;
  $('intro').hidden=Boolean(message);agree.checked=false;$('start').disabled=$('manual').disabled=true;$('status').textContent=message;
}
function prompt(){
  $('count').textContent=`Ракурс ${index+1} из ${views.length}`;
  $('prompt').textContent=views[index][1];
}
agree.onchange=()=>{$('start').disabled=$('manual').disabled=!agree.checked;};
$('cancel').onclick=()=>clear();
$('done').onclick=()=>clear('Готово, спасибо');
addEventListener('pagehide',()=>clear());
document.addEventListener('visibilitychange',()=>{if(document.hidden && stream)clear();});
$('start').onclick=async()=>{
  if(!agree.checked)return;
  const run=++generation;
  $('intro').hidden=true;$('cancel').hidden=false;$('switchManual').hidden=false;$('status').textContent='Открываем камеру…';
  try{
    if(!navigator.mediaDevices?.getUserMedia) throw new Error('secure');
    const camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'user',width:{ideal:1920},height:{ideal:1080}}});
    if(run!==generation){camera.getTracks().forEach(t=>t.stop());return;}
    stream=camera;video.srcObject=stream;await video.play();
    if(run!==generation)return;
    $('status').textContent='Загружаем модель на телефон…';
    const {FaceLandmarker,FilesetResolver}=await import('./vendor/package/vision_bundle.mjs');
    const files=await FilesetResolver.forVisionTasks('./vendor/package/wasm');
    const model=await FaceLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'},runningMode:'VIDEO',numFaces:2,outputFacialTransformationMatrixes:true});
    if(run!==generation){model.close();return;}
    detector=model;lastVideo=-1;lastCheck=0;$('capture').hidden=false;$('switchManual').hidden=false;prompt();requestAnimationFrame(t=>frame(t,run));
  }catch(e){if(run===generation){manualStart();$('status').textContent=e.name==='NotAllowedError'?'Камера закрыта. Можно снять ракурс вручную через системную камеру.':e.message==='secure'?'Откройте страницу по HTTPS.':'Автоматическая съёмка недоступна. Продолжите вручную.';}}
};
async function frame(t,run){
  if(run!==generation || !detector)return;
  try{
    if(video.readyState>=2 && video.currentTime!==lastVideo && t-lastCheck>=interval){
      lastVideo=video.currentTime;lastCheck=t;
      const before=performance.now();
      const ratio=Math.min(1,480/Math.max(video.videoWidth,video.videoHeight));
      const width=Math.round(video.videoWidth*ratio), height=Math.round(video.videoHeight*ratio);
      if(input.width!==width || input.height!==height){input.width=width;input.height=height;}
      inputCtx.drawImage(video,0,0,width,height);
      const result=detector.detectForVideo(input,t);
      interval=Math.min(300,Math.max(125,(performance.now()-before)*2));
      const points=result.faceLandmarks.length===1?result.faceLandmarks[0]:null;
      const raw=points?pose(result.facialTransformationMatrixes[0]?.data):null;
      const p=raw?{yaw:-raw.yaw,pitch:-raw.pitch,roll:raw.roll}:null;
      let q,faceWidth=0;
      if(points){
        const w=video.videoWidth,h=video.videoHeight;
        const left=Math.min(...points.map(v=>v.x))*w,right=Math.max(...points.map(v=>v.x))*w;
        const top=Math.min(...points.map(v=>v.y))*h,bottom=Math.max(...points.map(v=>v.y))*h;
        const side=Math.min(w,h);
        const inside=left>(w-side)/2 && right<(w+side)/2 && top>(h-side)/2 && bottom<(h+side)/2;
        faceWidth=inside?(right-left)/side:0;
        if(right>left && bottom>top){
          ctx.drawImage(video,left,top,right-left,bottom-top,0,0,96,96);
          q=quality(ctx.getImageData(0,0,96,96).data,96,96);
        }
      }
      const problem=verdict(q?p:null,q,views[index],faceWidth);
      if(problem){samples.length=0;$('status').textContent=problem;}
      else{
        $('status').textContent='Замрите на секунду…';
        if(hold(samples,p,t)){
          const shot=await jpeg(video,video.videoWidth,video.videoHeight,()=>run===generation);
          if(run!==generation)return;
          shots.push({...shot,method:'automatic',extension:'jpg',view:views[index][0],label:views[index][1],pose:p,quality:q,faceWidth});
          samples.length=0;segments[index++].classList.add('ok');
          if(index===views.length){offerExtras();return;}
          prompt();
        }
      }
    }
    requestAnimationFrame(next=>frame(next,run));
  }catch{if(run===generation){manualStart();$('status').textContent='Автоматическая съёмка прервалась. Продолжите вручную.';}}
}
function url(blob){const value=URL.createObjectURL(blob);urls.push(value);return value;}
async function review(run){
  stop();$('capture').hidden=true;$('switchManual').hidden=true;$('status').textContent='Готовим снимки…';
  const files=[], meta=[];
  for(const [i,{blob,thumbnail,label,...data}] of shots.entries()){
    const filename=`${i+1}-${data.view}.${data.extension}`;files.push([filename,blob]);meta.push({filename,...data});
    const figure=document.createElement('figure'), img=document.createElement('img'), caption=document.createElement('figcaption');
    img.src=url(thumbnail);img.alt=label;caption.textContent=label+(data.method==='manual'?' · вручную':'');figure.append(img,caption);$('photos').append(figure);
  }
  files.push(['capture.json',new Blob([JSON.stringify({sdk:'0.10.32',model:'float16/1',units:'degrees',mirrored:false,views:meta},null,2)])]);
  const file=await zip(files,{active:()=>run===generation,progress:(done,total)=>{if(run===generation)$('status').textContent=`Готовим ZIP: ${done} из ${total}`;}});if(run!==generation)return;
  archive=file;$('download').href=url(file);$('share').hidden=!navigator.canShare?.({files:[file]});
  $('review').hidden=false;$('status').textContent='';
}
$('share').onclick=async()=>{try{await navigator.share({files:[archive]});}catch(e){if(e.name!=='AbortError')$('status').textContent='Используйте «Сохранить ZIP».';}};

const manualViews=[...views,['ear-left','Попросите взрослого снять левое ухо'],['ear-right','Попросите взрослого снять правое ухо'],['back','Попросите взрослого снять затылок']];
const supported=new Set(['image/jpeg','image/png','image/webp','image/heic','image/heif']);
const encode=(canvas,q)=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?.type==='image/jpeg'?resolve(blob):reject(new Error('JPEG')),'image/jpeg',q));
async function jpeg(source,w,h,active){
  if(!active())throw new DOMException('Cancelled','AbortError');
  const canvas=document.createElement('canvas');
  const draw=(max)=>{
    const scale=Math.min(1,max/Math.max(w,h));
    canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
    const ctx=canvas.getContext('2d',{alpha:false});
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingQuality='high';ctx.drawImage(source,0,0,canvas.width,canvas.height);
  };
  try{
    draw(2560);
    let blob=await encode(canvas,.92);
    if(blob.size>2*1024*1024){draw(2048);blob=await encode(canvas,.86);}
    if(blob.size>2*1024*1024)throw new Error('JPEG too large');
    if(!active())throw new DOMException('Cancelled','AbortError');
    const width=canvas.width,height=canvas.height;
    draw(320);
    return {blob,thumbnail:await encode(canvas,.84),width,height};
  }finally{canvas.width=canvas.height=1;}
}
function offerExtras(){
  stop();$('capture').hidden=true;$('switchManual').hidden=true;
  $('status').textContent='Сняты семь основных ракурсов. Уши и затылок можно снять дополнительно вручную.';
  $('manualCapture').hidden=false;manualPrompt();
}
function clearStill(){
  stillSelection++;
  if(stillURL)URL.revokeObjectURL(stillURL);
  stillURL=undefined;pendingStill=undefined;$('still').value='';$('accept').disabled=true;
  $('stillPreview').removeAttribute('src');$('stillPreview').hidden=true;
}
function manualPrompt(){
  $('manualPrompt').textContent=manualViews[index][1];
  $('skipBack').hidden=index<views.length;
  $('still').setAttribute('capture',index<views.length?'user':'environment');
}
function manualStart(){
  generation++;stop();samples.length=0;
  for(const id of ['intro','capture','switchManual'])$(id).hidden=true;
  $('manualCapture').hidden=false;$('cancel').hidden=false;manualPrompt();
}
$('manual').onclick=()=>{if(agree.checked)manualStart();};
$('switchManual').onclick=()=>{manualStart();$('status').textContent='Проверка ракурса вручную.';};
$('still').onchange=async()=>{
  if(preparing)return;
  const file=$('still').files[0];clearStill();
  if(!file)return;
  if(!supported.has(file.type) || file.size>16*1024*1024){$('status').textContent='Выберите фото JPEG, PNG, WebP или HEIF до 16 МБ.';return;}
  const id=stillSelection, inputURL=URL.createObjectURL(file);
  const image=new Image();image.src=inputURL;
  preparing=true;$('still').disabled=true;$('status').textContent='Обрабатываем фото на телефоне…';
  try{
    await image.decode();
    const shot=await jpeg(image,image.naturalWidth,image.naturalHeight,()=>id===stillSelection);
    if(id!==stillSelection)return;
    stillURL=URL.createObjectURL(shot.thumbnail);
    const preview=$('stillPreview');preview.src=stillURL;preview.hidden=false;
    pendingStill={...shot,extension:'jpg'};
    $('accept').disabled=false;$('status').textContent='Снимок ждёт вашей проверки.';
  }catch{if(id===stillSelection)$('status').textContent='Не удалось обработать фото. Попробуйте другой JPEG.';}
  finally{image.removeAttribute('src');URL.revokeObjectURL(inputURL);preparing=false;$('still').disabled=false;}
};
function manualReview(){
  clearStill();$('manualCapture').hidden=true;
  const run=generation;
  review(run).catch(()=>{if(run===generation){clear();$('status').textContent='Не удалось собрать ZIP. Попробуйте начать заново.';}});
}
$('accept').onclick=()=>{
  if(!pendingStill)return;
  const [view,label]=manualViews[index];shots.push({...pendingStill,view,label,method:'manual',pose:null});
  clearStill();index++;$('status').textContent='';
  if(index===manualViews.length)manualReview();else manualPrompt();
};
$('skipBack').onclick=manualReview;
