const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const nav = [...document.querySelectorAll('.site-nav a[href^="#"]')].map(link => ({link, section: document.getElementById(link.hash.slice(1))})).filter(item => item.section);
const progress = document.createElement('div');
progress.className = 'motion-progress'; progress.setAttribute('aria-hidden','true'); document.body.append(progress);
let queued = false;
function updateScroll() {
  queued = false;
  const length = document.documentElement.scrollHeight - innerHeight;
  progress.style.transform = `scaleX(${length > 0 ? Math.min(1, scrollY / length) : 0})`;
  let active = nav[0];
  for (const item of nav) if (item.section.getBoundingClientRect().top < innerHeight * .4) active = item;
  for (const item of nav) item === active ? item.link.setAttribute('aria-current','location') : item.link.removeAttribute('aria-current');
}
function queueScroll() { if (!queued) { queued = true; requestAnimationFrame(updateScroll); } }
addEventListener('scroll',queueScroll,{passive:true}); addEventListener('resize',queueScroll); updateScroll();

// Local canvas rendering; no external 3D asset or library.
const canvas = document.getElementById('policy-orb');
const art = document.querySelector('.circuit-art');
if (canvas && art) {
  const ctx = canvas.getContext('2d');
  const count = 1050;
  const points = Array.from({length:count}, (_,i) => {
    const y = 1 - i / (count-1) * 2, radius = Math.sqrt(1-y*y), a = i * Math.PI * (3-Math.sqrt(5));
    return [Math.cos(a)*radius,y,Math.sin(a)*radius];
  });
  let w=1,h=1,visible=true,running=false,frame=0,last=0,yaw=.25,pitch=-.18,targetYaw=.25,targetPitch=-.18;
  function draw() {
    ctx.clearRect(0,0,w,h);
    const size=Math.min(w*.43,h*.43),cx=w*.52,cy=h*.48,cosy=Math.cos(yaw),siny=Math.sin(yaw),cosp=Math.cos(pitch),sinp=Math.sin(pitch);
    for (const [x,y,z] of points) {
      const rx=x*cosy+z*siny,rz=z*cosy-x*siny,ry=y*cosp-rz*sinp,depth=y*sinp+rz*cosp;
      const perspective=1.8/(1.8-depth*.35),front=(depth+1)/2;
      ctx.fillStyle=`rgba(42,51,235,${.13+front*.76})`;
      ctx.beginPath();ctx.arc(cx+rx*size*perspective,cy+ry*size*perspective,Math.max(.4,(.6+front*1.25)*size/220),0,Math.PI*2);ctx.fill();
    }
  }
  function resize() {
    const b=art.getBoundingClientRect();w=Math.max(1,b.width);h=Math.max(1,b.height);
    const d=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);ctx.setTransform(d,0,0,d,0,0);draw();
  }
  function start() { if (!running && !reduced.matches && visible && !document.hidden) {running=true;frame=requestAnimationFrame(tick);} }
  function stop() {cancelAnimationFrame(frame);running=false;last=0;}
  function tick(time) {
    running=false;if (reduced.matches || !visible || document.hidden) return;
    const delta=Math.min(48,time-(last||time));last=time;targetYaw+=delta*.00027;
    yaw+=(targetYaw-yaw)*.055;pitch+=(targetPitch-pitch)*.055;draw();start();
  }
  art.addEventListener('pointermove', e => {
    if (reduced.matches || e.pointerType==='touch') return;
    const b=art.getBoundingClientRect();targetPitch=-.18+((e.clientY-b.top)/b.height-.5)*.45;targetYaw+=((e.clientX-b.left)/b.width-.5)*.012;
  },{passive:true});
  art.addEventListener('pointerleave',()=>{targetPitch=-.18;});
  new ResizeObserver(resize).observe(art);
  new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;visible?start():stop();},{threshold:0}).observe(art);
  document.addEventListener('visibilitychange',()=>document.hidden?stop():start());
  reduced.addEventListener('change',()=>reduced.matches?(stop(),draw()):start());
  resize();start();
}
const selectors=['.story > .eyebrow','.story h2','.story-lead','.story-card','.story-economy','.section-head','.status-guide > div','.try-guide > div','.tapeout-guide','.console-grid > .panel','.action-grid > .panel','.proof-grid article','.how-grid > div','.deploy-note'];
const reveals=[...document.querySelectorAll(selectors.join(','))];
if (!reduced.matches && 'IntersectionObserver' in window) {
  const observer=new IntersectionObserver(entries=>{for(const entry of entries) if(entry.isIntersecting){entry.target.classList.add('is-visible');observer.unobserve(entry.target);}},{threshold:.07,rootMargin:'0px 0px -38px 0px'});
  for(const item of reveals){if(item.getBoundingClientRect().top<innerHeight*.95)continue;item.classList.add('motion-reveal');if(item.matches('.story-card,.status-guide > div,.proof-grid article'))item.style.setProperty('--reveal-delay',`${([...item.parentElement.children].indexOf(item)%3)*100}ms`);observer.observe(item);}
  reduced.addEventListener('change',()=>{if(reduced.matches)reveals.forEach(item=>item.classList.add('is-visible'));});
}
if(!reduced.matches){
  document.querySelectorAll('.hero-line').forEach((line,i)=>line.animate([{opacity:0,transform:'translateY(26px)'},{opacity:1,transform:'translateY(0)'}],{duration:850,delay:90+i*130,easing:'cubic-bezier(.19,1,.22,1)'}));
  document.querySelectorAll('.hero-copy > p,.hero-proof,.hero-actions').forEach((item,i)=>item.animate([{opacity:0,transform:'translateY(16px)'},{opacity:1,transform:'translateY(0)'}],{duration:700,delay:420+i*110,easing:'ease-out'}));
}
const verdict=document.getElementById('sim-verdict');
document.querySelectorAll('.sim-controls input,.sim-controls select').forEach(input=>input.addEventListener('input',()=>{if(reduced.matches)return;verdict?.classList.remove('motion-flash');void verdict?.offsetWidth;verdict?.classList.add('motion-flash');}));
