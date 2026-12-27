const deg = n => n * 180 / Math.PI;
export const views = [
  ['front','Смотрите прямо',0,0], ['left-q','Начните поворот влево',-23,0],
  ['left','Продолжайте влево',-44,0], ['right-q','Начните поворот вправо',23,0],
  ['right','Продолжайте вправо',44,0], ['up','Слегка поднимите подбородок',0,18],
  ['down','Слегка опустите подбородок',0,-18]
];
// Web returns the packed column-major face-to-camera transform.
export function pose(m) {
  if (!m || m.length !== 16 || !Array.from(m).every(Number.isFinite)) return null;
  return {yaw:deg(Math.atan2(m[8],m[10])), pitch:deg(Math.atan2(-m[9],Math.hypot(m[8],m[10]))), roll:deg(Math.atan2(m[1],m[5]))};
}
export function quality(rgba,w,h) {
  const y = Float32Array.from({length:w*h},(_,i)=>.2126*rgba[i*4]+.7152*rgba[i*4+1]+.0722*rgba[i*4+2]);
  let sum=0, clipped=0, lap=0;
  for (const n of y) { sum+=n; clipped+=Number(n<16 || n>245); }
  for(let j=1;j<h-1;j++) for(let i=1;i<w-1;i++){
    const p=j*w+i; lap+=(4*y[p]-y[p-1]-y[p+1]-y[p-w]-y[p+w])**2;
  }
  return {light:sum/y.length, clipped:clipped/y.length, sharpness:lap/((w-2)*(h-2))};
}
// Require consecutive face measurements. A dark frame never counts, even
// before the hint appears or while exposure is recovering.
export function lighting(state,q){
  if(!q){state.dark=false;state.count=0;return '';}
  const threshold=state.dark?60:52;
  const changed=state.dark?q.light>=threshold:q.light<threshold;
  state.count=changed?state.count+1:0;
  if(state.count>=3){state.dark=!state.dark;state.count=0;}
  if(state.dark)return 'Включите свет';
  return q.light<52?'Проверяем освещение…':'';
}
export function verdict(p,q,view,faceWidth) {
  if(!p) return 'В кадре должно быть одно лицо.';
  if(faceWidth<.25 || faceWidth>.72) return 'Поместите лицо в овал.';
  if(q.light<52) return 'Проверяем освещение…';
  if(q.light>214 || q.clipped>.36) return 'Уберите прямой свет с лица.';
  if(q.sharpness<42) return 'Снимок размытый. Держите телефон неподвижно.';
  if(Math.abs(p.yaw-view[2])>8 || Math.abs(p.pitch-view[3])>8 || Math.abs(p.roll)>13) return view[1];
  return '';
}
export function hold(samples,p,t) {
  const previous=samples[samples.length-1];
  if(previous && (t-previous.t>400 || Math.hypot(p.yaw-previous.yaw,p.pitch-previous.pitch,p.roll-previous.roll)>5)) samples.length=0;
  samples.push({...p,t});
  if(samples.length>10) samples.shift();
  return samples.length>=3 && t-samples[0].t>=420 && ['yaw','pitch','roll'].every(k=>Math.max(...samples.map(s=>s[k]))-Math.min(...samples.map(s=>s[k]))<=6);
}
