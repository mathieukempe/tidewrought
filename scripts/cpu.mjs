// Times the JavaScript cost per frame (no GPU work) of idling and sculpting: node scripts/cpu.mjs
import { open } from './browser.mjs';

const {page,close}=await open('webgl','quality=high&seed=1989',{width:320,height:200});
 console.log(await page.evaluate(()=>{const t=window.tidewrought,w=t.world,v=t.view;t.engine.stopRenderLoop();const orig=v.scene.render;v.scene.render=()=>{};const b={x:8,z:-18,radius:9,visible:true,active:true,mode:'raise'};
 const time=(n,f)=>{const a=[];for(let i=0;i<n;i++){const s=performance.now();f(i);a.push(performance.now()-s)}a.sort((x,y)=>x-y);return `median ${a[n>>1].toFixed(1)} ms, p95 ${a[Math.floor(n*.95)].toFixed(1)} ms`};
 const r={idle:time(120,()=>{w.update(1/60);v.frame(1/60,{...b,active:false,visible:false})})};w.beginStroke(8,-18);
 r.sculptMax=time(80,(i)=>{b.x=8+i*.1;w.stroke('raise',b.x,b.z,9,1/60);w.update(1/60);v.frame(1/60,b)});
 let c;r.sculptCoast=(c=w.hf,time(60,()=>{w.stroke('raise',-34,20,4,1/60);v.frame(1/60,b)}));
 const s=performance.now();new w.constructor(5);r.newWorld=(performance.now()-s).toFixed(0)+' ms';v.scene.render=orig;return JSON.stringify(r,null,1)}));await close();
