import {views,pose,quality,verdict,hold,lighting} from './logic.mjs?v=scan6';
import {startRecording} from './recording.mjs?v=scan6';
import {zip} from './zip.mjs?v=scan6';
const $=id=>document.getElementById(id), video=$('video');
const samples=[], shots=[], urls=[], segments=[];
let pendingStill, stillURL, stillSelection=0, preparing=false;
let centering=false, guideSize;
const lightState={dark:false,count:0};
const recenterAt=new Set([3,5,6]);
let generation=0, stream, detector, recording, savedClip, loadTimer, lastAccepted, slowFrames=0, index=0, lastVideo=-1, lastCheck=0, interval=125;
const input=document.createElement('canvas'), inputCtx=input.getContext('2d');
const probe=document.createElement('canvas');probe.width=probe.height=96;
const ctx=probe.getContext('2d',{willReadFrequently:true});
const directions=['','←','←','→','→','↑','↓'];
const ovalIds=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
const ring=$('ring'), guide=$('guide'), outline=$('outline'), correction=$('correction');
for(let i=0;i<views.length*6;i++){
  const line=document.createElementNS('http://www.w3.org/2000/svg','line');
  ring.append(line);segments.push(line);
}
function attrs(element,values){
  for(const [key,value] of Object.entries(values))element.setAttribute(key,value);
}
function layoutRing(){
  const {width:w,height:h}=ring.getBoundingClientRect();
  if(!w || !h)return;
  const cx=w/2,cy=h*.42,rx=Math.min(w*.33,h*.23),ry=rx*1.32;
  guideSize={cx,cy,rx,ry};
  attrs(guide,{cx,cy,rx,ry});
  for(const [i,line] of segments.entries()){
    const a=(i+.5)*2*Math.PI/segments.length-Math.PI/2;
    const x=Math.cos(a), y=Math.sin(a);
    attrs(line,{x1:cx+x*(rx+8),y1:cy+y*(ry+8),x2:cx+x*(rx+15),y2:cy+y*(ry+15)});
  }
}
addEventListener('resize',layoutRing);
function trackOutline(points){
  const w=video.videoWidth,h=video.videoHeight,vw=video.clientWidth,vh=video.clientHeight;
  if(!points || points.length<468 || !w || !h){outline.removeAttribute('points');return;}
  const scale=Math.max(vw/w,vh/h);
  const px=x=>vw/2+(.5-x)*w*scale,py=y=>vh/2+(y-.5)*h*scale;
  attrs(outline,{points:ovalIds.map(id=>`${px(points[id].x).toFixed(1)},${py(points[id].y).toFixed(1)}`).join(' ')});
  return {px,py,vw,vh};
}
function positionAdvice(bounds){
  if(!bounds || !guideSize)return null;
  const {cx,cy,rx,ry}=guideSize;
  const {left,right,top,bottom}=bounds;
  const x=(left+right)/2,y=(top+bottom)/2;
  const dx=cx-x,dy=cy-y;
  const w=right-left,h=bottom-top;
  if(w>2.5*rx || h>2.34*ry)return {label:'Отодвиньте телефон'};
  if(w<rx*.83 || h<ry*1.03)return {label:'Поднесите телефон ближе'};
  const offX=Math.abs(dx)>rx*.28 || left<cx-rx*1.13 || right>cx+rx*1.13;
  const offY=Math.abs(dy)>ry*.20 || top<cy-ry*1.16 || bottom>cy+ry*1.16;
  if(!offX && !offY)return null;
  if(offY && (!offX || Math.abs(dy)/ry>=Math.abs(dx)/rx)){
    return {label:dy<0?'Лицо ниже овала. Опустите телефон':'Лицо выше овала. Поднимите телефон',x,y,dx:0,dy:Math.sign(dy)};
  }
  return {label:dx<0?'Верните лицо левее в овал':'Верните лицо правее в овал',x,y,dx:Math.sign(dx),dy:0};
}
function showPosition(advice){
  ring.classList.toggle('adjust',Boolean(advice));
  if(!advice?.dx && !advice?.dy){correction.removeAttribute('d');return;}
  const {dx,dy}=advice;
  const {cx,cy,rx,ry}=guideSize;
  // Put the arrow next to the edge from which the face needs to return.
  const x=cx-dx*(rx+20),y=cy-dy*(ry+20);
  const tipX=x+dx*24,tipY=y+dy*24;
  attrs(correction,{d:`M ${x} ${y} L ${tipX} ${tipY} m ${-dx*8-dy*7} ${-dy*8+dx*7} L ${tipX} ${tipY} l ${-dx*8+dy*7} ${-dy*8-dx*7}`});
}
function showProgress(){
  for(const [i,line] of segments.entries())line.classList.toggle('ok',i<index*6);
}
function stop(){
  clearTimeout(loadTimer);
  stream?.getTracks().forEach(t=>t.stop());stream=undefined;video.srcObject=null;
  detector?.close();detector=undefined;
}
function clear(message=''){
  generation++;recording && recording.discard();recording=undefined;savedClip=undefined;stop();clearStill();
  for(const url of urls.splice(0)) URL.revokeObjectURL(url);
  shots.length=samples.length=0;index=0;centering=false;lastAccepted=0;slowFrames=0;trackOutline(null);
  $('photos').replaceChildren();$('download').removeAttribute('href');
  showProgress();showPosition(null);lighting(lightState,null);
  for(const id of ['capture','manualCapture','review','cancel','switchManual'])$(id).hidden=true;
  $('intro').hidden=Boolean(message);$('hint').textContent='';$('status').textContent=message;
}
function prompt(){
  $('count').textContent=`${index} из ${views.length} снято`;
  $('direction').textContent=centering?'◎':directions[index];
  $('prompt').textContent=centering?'Верните голову в центр':views[index][1];
}
$('cancel').onclick=()=>clear();
addEventListener('pagehide',()=>clear());
document.addEventListener('visibilitychange',()=>{if(document.hidden && stream)clear();});
$('start').onclick=async()=>{
  const run=++generation;
  $('intro').hidden=true;$('cancel').hidden=false;$('capture').hidden=false;
  $('prompt').textContent='Открываем камеру…';$('status').textContent='';layoutRing();
  try{
    if(!navigator.mediaDevices?.getUserMedia) throw new Error('secure');
    const camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'user',width:{ideal:1920},height:{ideal:1080}}});
    if(run!==generation){camera.getTracks().forEach(t=>t.stop());return;}
    stream=camera;video.srcObject=stream;await video.play();
    if(run!==generation)return;
    $('prompt').textContent='Готовим съёмку…';
    loadTimer=setTimeout(()=>{if(run===generation)$('switchManual').hidden=false;},12000);
    const {FaceLandmarker,FilesetResolver}=await import('./vendor/package/vision_bundle.mjs');
    const files=await FilesetResolver.forVisionTasks('./vendor/package/wasm');
    const model=await FaceLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'},runningMode:'VIDEO',numFaces:2,outputFacialTransformationMatrixes:true});
    if(run!==generation){model.close();return;}
    clearTimeout(loadTimer);detector=model;lastVideo=-1;lastCheck=0;lastAccepted=performance.now();slowFrames=0;interval=125;$('switchManual').hidden=true;prompt();requestAnimationFrame(t=>frame(t,run));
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
      const cost=performance.now()-before;
      interval=Math.min(300,Math.max(125,cost*2));
      slowFrames=cost>240?slowFrames+1:0;
      if(slowFrames>=5 || t-lastAccepted>24000)$('switchManual').hidden=false;
      const points=result.faceLandmarks.length===1?result.faceLandmarks[0]:null;
      const screen=trackOutline(points);
      const raw=points?pose(result.facialTransformationMatrixes[0]?.data):null;
      const p=raw?{yaw:-raw.yaw,pitch:-raw.pitch,roll:raw.roll}:null;
      let q,faceWidth=0,advice;
      if(points){
        const w=video.videoWidth,h=video.videoHeight;
        const left=Math.min(...points.map(v=>v.x))*w,right=Math.max(...points.map(v=>v.x))*w;
        const top=Math.min(...points.map(v=>v.y))*h,bottom=Math.max(...points.map(v=>v.y))*h;
        const {px,py,vw,vh}=screen || {};
        if(screen){
          const bounds={left:px(right/w),right:px(left/w),top:py(top/h),bottom:py(bottom/h)};
          advice=positionAdvice(bounds);
          faceWidth=(bounds.right-bounds.left)/vw;
        }
        if(right>left && bottom>top){
          ctx.drawImage(video,left,top,right-left,bottom-top,0,0,96,96);
          q=quality(ctx.getImageData(0,0,96,96).data,96,96);
        }
      }
      showPosition(advice);
      const lightProblem=lighting(lightState,q);
      if(recording===undefined && index===0 && p && q && !lightProblem && !advice && q.light<=214 && q.clipped<=.36 && q.sharpness>=42 && faceWidth>=.25 && faceWidth<=.72){
        recording=startRecording(stream) || false;
      }
      if(recording && p && q && !lightProblem && !advice && q.light>=52 && q.light<=214 && q.clipped<=.36 && q.sharpness>=42)recording.sample(p,q);
      const target=centering?views[0]:views[index];
      const problem=lightProblem || advice?.label || verdict(q?p:null,q,target,faceWidth);
      if(problem){
        samples.length=0;showProgress();$('prompt').textContent=(lightProblem==='Включите свет'?lightProblem:advice?.label) || (centering?'Верните голову в центр':views[index][1]);
        $('direction').textContent=advice?'':centering?'◎':directions[index];
        $('hint').textContent=problem==='Включите свет'?'Лицо слишком тёмное для съёмки.':problem==='Проверяем освещение…'?problem:advice?'':problem===target[1]?'':problem;
      }else{
        prompt();
        const ready=hold(samples,p,t);
        $('hint').textContent=centering?'':'Задержитесь на мгновение';
        if(ready){
          if(centering){
            centering=false;lastAccepted=t;samples.length=0;prompt();
            requestAnimationFrame(next=>frame(next,run));return;
          }
          const videoMs=recording?recording.offset():null;
          const shot=await jpeg(video,video.videoWidth,video.videoHeight,()=>run===generation);
          if(run!==generation)return;
          shots.push({...shot,method:'automatic',extension:'jpg',view:views[index][0],label:views[index][1],pose:p,quality:q,faceWidth,videoMs});
          samples.length=0;lastAccepted=t;index++;
          showProgress();
          centering=recenterAt.has(index);
          if(index===views.length){await review(run);return;}
          prompt();
        }
      }
    }
    requestAnimationFrame(next=>frame(next,run));
  }catch{if(run===generation){manualStart();$('status').textContent='Автоматическая съёмка прервалась. Продолжите вручную.';}}
}
function url(blob){const value=URL.createObjectURL(blob);urls.push(value);return value;}
async function review(run){
  $('capture').hidden=true;$('switchManual').hidden=true;$('status').textContent='Готовим архив…';
  const clip=recording?await recording.finish():savedClip;
  if(run!==generation)return;
  recording=undefined;savedClip=clip;stop();
  for(const preview of urls.splice(0))URL.revokeObjectURL(preview);
  $('photos').replaceChildren();
  const files=[], meta=[];
  for(const [i,{blob,thumbnail,label,...data}] of shots.entries()){
    const filename=`${i+1}-${data.view}.${data.extension}`;files.push([filename,blob]);meta.push({filename,...data});
    const figure=document.createElement('figure'), img=document.createElement('img'), caption=document.createElement('figcaption');
    img.src=url(thumbnail);img.alt=label;caption.textContent=label+(data.method==='manual'?' · вручную':'');figure.append(img,caption);$('photos').append(figure);
  }
  if(clip)files.push([clip.file,clip.blob]);
  if(!clip)for(const view of meta)delete view.videoMs;
  files.push(['capture.json',new Blob([JSON.stringify({sdk:'0.10.32',model:'float16/1',units:'degrees',mirrored:false,views:meta,video:clip?{file:clip.file,audio:false,poses:clip.poses}:null},null,2)])]);
  const file=await zip(files,{active:()=>run===generation,progress:(done,total)=>{if(run===generation)$('status').textContent=`Готовим ZIP: ${done} из ${total}`;}});if(run!==generation)return;
  $('download').href=url(file);
  $('resultText').textContent=`Снимков: ${shots.length}.${clip?' В архиве также короткое видео без звука.':' Видео не сохранено. В архиве будут снимки.'}`;
  $('extras').hidden=index!==views.length;$('review').hidden=false;$('cancel').hidden=true;$('status').textContent='';
}

const manualViews=[...views,['ear-left','Снимите левое ухо'],['ear-right','Снимите правое ухо'],['back','Снимите затылок']];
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
function clearStill(){
  stillSelection++;
  if(stillURL)URL.revokeObjectURL(stillURL);
  stillURL=undefined;pendingStill=undefined;$('still').value='';$('accept').disabled=true;
  $('stillPreview').removeAttribute('src');$('stillPreview').hidden=true;
}
function manualPrompt(){
  $('manualPrompt').textContent=manualViews[index][1];
  $('manualCount').textContent=index<views.length?`Ракурс ${index+1} из ${views.length}`:'Дополнительный ракурс';
  $('skipBack').hidden=index<views.length;
  $('still').setAttribute('capture',index<views.length?'user':'environment');
}
function manualStart(){
  generation++;recording && recording.discard();recording=undefined;stop();samples.length=0;
  for(const id of ['intro','capture','switchManual'])$(id).hidden=true;
  $('manualCapture').hidden=false;$('cancel').hidden=false;manualPrompt();
}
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

$('extras').onclick=()=>{ $('review').hidden=true;$('manualCapture').hidden=false;manualPrompt(); };
