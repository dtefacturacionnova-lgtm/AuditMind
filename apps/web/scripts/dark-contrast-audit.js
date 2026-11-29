// Auditoría de contraste del MODO OSCURO (plan docs/modo-oscuro-plan.md, fases 0 y 5). Herramienta de desarrollo: no se usa en la app.
// Uso: con la app local abierta y la sesión iniciada, pega todo este archivo en la consola del navegador (o en javascript_tool) en cada pantalla.
// Fuerza data-theme="dark" (sin guardar nada), apaga transiciones y devuelve las parejas texto/fondo que no pasan 4.5:1 (3:1 en texto grande),
// los campos de formulario ilegibles y las superficies claras que quedaron en oscuro. Recarga la página para volver al tema de siempre.
(async () => {
await new Promise(r=>setTimeout(r,4000));
{const st=document.createElement('style');st.textContent='*,*::before,*::after{transition:none!important;animation:none!important}';document.head.appendChild(st);}
document.documentElement.dataset.theme='dark';await new Promise(r=>setTimeout(r,300));
const P=c=>{const m=/rgba?\(([^)]+)\)/.exec(c||'');if(!m)return null;const p=m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);return{r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}};
const L=v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4};const Y=c=>0.2126*L(c.r)+0.7152*L(c.g)+0.0722*L(c.b);
const B=(t,b)=>({r:t.r*t.a+b.r*(1-t.a),g:t.g*t.a+b.g*(1-t.a),b:t.b*t.a+b.b*(1-t.a),a:1});const R=(a,b)=>{const[x,y]=[Y(a),Y(b)].sort((p,q)=>q-p);return(x+0.05)/(y+0.05)};
const H=c=>'#'+[c.r,c.g,c.b].map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
const PG=P(getComputedStyle(document.body).backgroundColor);
const BG=el=>{const s=[];for(let e=el;e;e=e.parentElement){const c=P(getComputedStyle(e).backgroundColor);if(c&&c.a>0){s.push(c);if(c.a>=1)break}}let b={...PG,a:1};for(let i=s.length-1;i>=0;i--)b=B(s[i],b);return b};
const colorCls=el=>((typeof el.className==='string'?el.className:'').split(/\s+/).filter(c=>/^(text|bg|placeholder)-/.test(c)&&!/^text-(xs|sm|base|lg|xl|\d|\[|left|right|center)/.test(c)).join(' ')).slice(0,70);
const pairs={};let checked=0,failed=0;const fields={};const lightSurf={};
for(const el of document.querySelectorAll('body *')){const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;const cs=getComputedStyle(el);if(cs.visibility==='hidden'||cs.display==='none')continue;
const bc=P(cs.backgroundColor);if(bc&&bc.a>0.9&&Y(bc)>0.5){const k=colorCls(el)||el.tagName;lightSurf[k]=(lightSurf[k]||0)+1}
if(/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)){const b=BG(el);const f=P(cs.color);const rr=f?R(B(f,b),b):0;if(Y(b)>0.5||rr<4.5){fields[H(b)+' '+(f?H(f):'?')+' '+rr.toFixed(2)]=(fields[H(b)+' '+(f?H(f):'?')+' '+rr.toFixed(2)]||0)+1}}
if(![...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))continue;const f0=P(cs.color);if(!f0)continue;const b=BG(el);const f=B(f0,b);const sz=parseFloat(cs.fontSize);const need=sz>=24||(sz>=18.66&&parseInt(cs.fontWeight)>=700)?3:4.5;const rr=R(f,b);checked++;
if(rr<need){failed++;const k=H(f)+'/'+H(b);const e=pairs[k]||(pairs[k]={n:0,r:rr,ex:new Set()});e.n++;if(e.ex.size<3)e.ex.add(colorCls(el)||el.tagName)}}
return ({url:location.pathname,checked,failed,pairs:Object.entries(pairs).sort((a,b)=>b[1].n-a[1].n).slice(0,14).map(([k,v])=>`${v.n}x ${v.r.toFixed(2)} ${k} :: ${[...v.ex].join(' | ')}`),fields,lightSurf:Object.entries(lightSurf).slice(0,8)});
})();
