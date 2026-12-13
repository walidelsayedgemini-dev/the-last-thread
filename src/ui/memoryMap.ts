import { MEMORY_PLACES, REGIONS } from '../data/memoryWorld'
import { arabicDigits } from '../core/clock'
import { h, svg } from './dom'
import { resolveMemoryScene } from './memoryScene'
import { archivePlate, world } from './memoryCartography'
import '../styles/memorySurvey.css'

export type ArchiveMapPoint = { region:number; title:string; district:string; lat:number; lng:number }
type XY = {x:number;y:number}
type Group = XY & {members:ArchiveMapPoint[]}
type Box = {left:number;right:number;top:number;bottom:number}
const overlap=(a:Box,b:Box)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top
const locations=REGIONS.map((r,region)=>({region,title:r[0],district:r[1],lat:r[7],lng:r[8]}))
export const archiveMapPoints=()=>locations.slice()
const middle=(g:Group,p:Group,k:'x'|'y')=>(g[k]*g.members.length+p[k]*p.members.length)/(g.members.length+p.members.length)
/** Cluster in CSS pixels, never in degrees. Merged centroids are checked again for collisions. */
export function archiveClusters(points:readonly ArchiveMapPoint[], project:(p:ArchiveMapPoint)=>XY):Group[]{
  const groups=points.map(p=>({...project(p),members:[p]}))
  for(;;){let best=52, a=-1,b=-1
    for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){
      const dist=Math.hypot(groups[i].x-groups[j].x,groups[i].y-groups[j].y)
      if(dist<best){best=dist;a=i;b=j}
    }
    if(a<0)break
    const p=groups[a],q=groups[b];groups[a]={x:middle(p,q,'x'),y:middle(p,q,'y'),members:[...p.members,...q.members].sort((u,v)=>u.region-v.region)};groups.splice(b,1)
  }
  return groups
}
const text=(s:string,x:number,y:number,cls:string)=>{const node=svg('text',{x,y,class:cls,'text-anchor':'middle'});node.textContent=s;return node}
const short=(p:ArchiveMapPoint)=>p.title.split(' · ')[0].replace(' وترام الرمل','').replace(' والحدائق','').replace(' وميدان الجندي المجهول','').replace(' ومكتبة الإسكندرية','')
function caption(g:Group){const r=g.members.map(p=>p.region);if(r.length===1)return short(g.members[0]);if(r.includes(0)||r.includes(2)||r.includes(8))return 'قرى أبيس';if(r.includes(20)||r.includes(21))return 'وسط البلد';if(r.includes(36))return 'شرق الإسكندرية';if(r.includes(31)||r.includes(34))return 'خط الساحل';return short(g.members[Math.floor(g.members.length/2)])}

/** The plate is schematic; approximate coordinates are shared with the optional geographic layer. */
export class MemoryMap {
  readonly el=h('div',{class:'memory-map-canvas survey-canvas',role:'group','aria-label':'لوحة مناطق أرشيف ياسين'})
  private readonly drawing=svg('svg',{class:'memory-map-svg',role:'group','aria-label':'خريطة تخطيطية غير مقيّسة'})
  private readonly plate=archivePlate()
  private readonly dossier=h('aside',{class:'survey-dossier',dir:'rtl','aria-label':'بطاقة المنطقة المختارة'})
  private readonly pins=svg('g',{class:'survey-pins'})
  private readonly sheet=h('div',{class:'survey-sheet',role:'group','aria-label':'اختار منطقة من المجموعة',hidden:true,dir:'rtl'})
  private readonly readout=h('span',{class:'survey-readout','aria-hidden':'true'})
  private readonly observer:ResizeObserver
  private points:ArchiveMapPoint[]=[]
  private active?:number
  private cx=0; private cy=0; private fit=1; private zoom=1; private key=''; private width=0; private height=0
  private opened?:string
  private drag?:XY & {id:number;bx:number;by:number}
  constructor(private readonly options:{onSelect:(region:number)=>void}){
    this.drawing.append(this.plate,this.pins)
    const compass=h('span',{class:'survey-compass','aria-hidden':'true'},'ش');compass.append(h('i',null))
    this.el.append(this.drawing,this.dossier,compass,this.readout,this.sheet)
    this.observer=new ResizeObserver(()=>{if(this.width!==this.drawing.clientWidth || this.height!==this.drawing.clientHeight)this.frame()});this.observer.observe(this.drawing)
    this.el.addEventListener('keydown',event=>{if(event.key==='Escape'&&!this.sheet.hidden){event.preventDefault();event.stopPropagation();this.dismiss(true)}})
    this.drawing.addEventListener('pointerdown',e=>{if(this.zoom===1||(e.target as Element).closest('[role=button]'))return;this.drag={id:e.pointerId,x:e.clientX,y:e.clientY,bx:this.cx,by:this.cy};this.drawing.setPointerCapture(e.pointerId)})
    this.drawing.addEventListener('pointermove',e=>{const d=this.drag;if(!d||d.id!==e.pointerId)return;const s=this.zoom*this.fit;this.cx=d.bx-(e.clientX-d.x)/s;this.cy=d.by-(e.clientY-d.y)/s;this.clampCenter();this.paint()})
    const stop=()=>{this.drag=undefined};this.drawing.addEventListener('pointerup',stop);this.drawing.addEventListener('pointercancel',stop)
  }
  update(points:readonly ArchiveMapPoint[],activeRegion?:number){
    const key=points.map(p=>p.region).join(',');const filtered=key!==this.key;const selected=this.active!==activeRegion
    if(selected||filtered||!this.dossier.childElementCount)this.card(activeRegion)
    this.key=key;this.points=[...points];this.active=activeRegion;this.dismiss(false)
    if(filtered||!this.width)this.frame();else{if(selected&&this.zoom>1)this.centerActive();this.paint()}
  }
  private card(id?:number){
    this.dossier.replaceChildren()
    const place=MEMORY_PLACES.find(p=>p.region===id)
    if(!place){this.dossier.append(h('p',null,'مفيش منطقة مطابقة'));return}
    const region=REGIONS[place.region],photo=resolveMemoryScene(place,false)
    this.dossier.append(h('img',{src:photo.src,alt:'',decoding:'async'}),h('div',{class:'survey-card-copy'},
      h('small',null,`بطاقة المنطقة  /  ${arabicDigits(String(place.region+1).padStart(2,'0'))}`),
      h('strong',null,region[0]),h('p',null,region[2]),h('bdi',{dir:'ltr'},`${region[7].toFixed(4)}° N  ·  ${region[8].toFixed(4)}° E`)))
  }
  private frame(){this.width=this.drawing.clientWidth;this.height=this.drawing.clientHeight;if(!this.width||!this.height)return
    const pts=(this.points.length?this.points:locations).map(p=>world(p.lat,p.lng));const xx=pts.map(p=>p.x),yy=pts.map(p=>p.y)
    const x1=Math.min(...xx),x2=Math.max(...xx),y1=Math.min(...yy),y2=Math.max(...yy)
    this.cx=(x1+x2)/2;this.cy=(y1+y2)/2;this.fit=Math.min((this.width-90)/Math.max(195,x2-x1),(this.height-115)/Math.max(190,y2-y1));this.fit=Math.max(.04,this.fit);this.zoom=1;this.paint()
  }
  private centerActive(){const p=this.points.find(a=>a.region===this.active);if(p){const {x,y}=world(p.lat,p.lng);this.cx=x;this.cy=y}}
  private clampCenter(){const ps=locations.map(p=>world(p.lat,p.lng));this.cx=Math.min(Math.max(...ps.map(p=>p.x))+45,Math.max(Math.min(...ps.map(p=>p.x))-45,this.cx));this.cy=Math.min(Math.max(...ps.map(p=>p.y))+45,Math.max(Math.min(...ps.map(p=>p.y))-45,this.cy))}
  zoomIn(){this.dismiss(false);if(this.zoom===1)this.centerActive();this.zoom=Math.min(12,this.zoom*1.7);this.paint()}
  zoomOut(){this.dismiss(false);this.zoom=Math.max(1,this.zoom/1.7);if(this.zoom<1.01){this.frame();return}this.paint()}
  resetView(){this.dismiss(false);this.frame()}
  destroy(){this.observer.disconnect();this.el.remove()}
  private pinFor(region:number){return [...this.pins.querySelectorAll<SVGGElement>('[data-members]')].find(p=>p.dataset.members?.split(',').includes(String(region)))}
  private dismiss(focus:boolean){const origin=this.opened;this.opened=undefined;this.sheet.hidden=true;this.sheet.replaceChildren();if(focus&&origin)this.pins.querySelector<SVGGElement>(`[data-members="${origin}"]`)?.focus()}
  private choose(g:Group){
    if(g.members.length===1){const id=g.members[0].region;this.options.onSelect(id);this.pinFor(id)?.focus({preventScroll:true});return}
    this.opened=g.members.map(p=>p.region).join(',');this.sheet.replaceChildren();this.sheet.hidden=false
    const close=h('button',{type:'button',class:'survey-close',onclick:()=>this.dismiss(true),'aria-label':'اقفل قائمة المجموعة'},'×')
    const list=h('div',{class:'survey-members'});for(const p of g.members){const btn=h('button',{type:'button','data-region-choice':p.region,'aria-pressed':String(p.region===this.active),onclick:()=>{this.dismiss(false);this.options.onSelect(p.region);this.pinFor(p.region)?.focus({preventScroll:true})}},p.title);list.append(btn)}
    this.sheet.append(h('header',null,h('strong',null,`اختار منطقة · ${arabicDigits(g.members.length)}`),close),list);(list.querySelector<HTMLButtonElement>('[aria-pressed="true"]')??list.querySelector('button'))?.focus({preventScroll:true})
  }
  private paint(){const w=this.width,h=this.height;if(!w||!h)return;const s=this.fit*this.zoom,ox=w/2-this.cx*s,oy=h/2-this.cy*s
    this.el.dataset.zoom=String(this.zoom);this.drawing.setAttribute('viewBox',`0 0 ${w} ${h}`);this.plate.setAttribute('transform',`translate(${ox} ${oy}) scale(${s})`)
    const project=(p:ArchiveMapPoint)=>{const pos=world(p.lat,p.lng);return {x:pos.x*s+ox,y:pos.y*s+oy}}
    const groups=archiveClusters(this.points,project).filter(g=>g.x>=21&&g.x<=w-21&&g.y>=21&&g.y<=h-21)
    const has=(g:Group)=>g.members.some(p=>p.region===this.active)
    const occupied:Box[]=[...groups.map(g=>({left:g.x-20,right:g.x+20,top:g.y-21,bottom:g.y+21})),{left:4,right:42,top:3,bottom:57},{left:3,right:110,top:h-28,bottom:h}]
    this.pins.replaceChildren();this.readout.textContent=`لوحة ياسين  /  ${arabicDigits(this.zoom===1?'٠١':Math.ceil(Math.log(this.zoom)/Math.log(1.7))+1)}`
    const sea=world(31.25,29.874),sx=sea.x*s+ox,sy=sea.y*s+oy
    if(w>330&&sx>53&&sx<w-50&&sy>25&&sy<h-30){const tb={left:sx-54,right:sx+54,top:sy-18,bottom:sy+6};if(!occupied.some(b=>overlap(b,tb))){this.pins.append(text('البحر المتوسط',sx,sy,'survey-sea-label'));occupied.push(tb)}}
    for(const g of groups.sort((a,b)=>Number(has(b))-Number(has(a))||b.members.length-a.members.length)){
      const selected=has(g),multi=g.members.length>1,ids=g.members.map(p=>p.region).join(','),label=caption(g)
      const group=svg('g',{class:`survey-marker${selected?' selected':''} ${multi?'batch':'single'}`,transform:`translate(${g.x.toFixed(2)} ${g.y.toFixed(2)})`,role:'button',tabindex:'0','data-members':ids,'aria-label':multi?`اختار من ${arabicDigits(g.members.length)} مناطق قرب ${label}`:g.members[0].title,'aria-pressed':String(selected)})
      const title=svg('title',{});title.textContent=multi?`${label}: ${g.members.map(p=>p.title).join('، ')}`:g.members[0].title
      group.append(title,svg('circle',{r:22,class:'survey-hit'}),svg('circle',{r:multi?17:13,class:'survey-ring'}),svg('circle',{r:multi?14:10,class:'survey-face'}))
      if(multi)group.append(text(arabicDigits(g.members.length),0,5,'survey-count'));else group.append(svg('path',{class:'survey-star',d:'M0 -5 4 0 0 5 -4 0Z'}))
      const len=Math.min(130,label.length*6.5+12);for(const [dx,dy] of [[0,32],[0,-26],[24+len/2,4],[-24-len/2,4]]){const cx=g.x+dx,cy=g.y+dy;const b={left:cx-len/2,right:cx+len/2,top:cy-13,bottom:cy+4};if(b.left<3||b.right>w-3||b.top<2||b.bottom>h-4||occupied.some(box=>overlap(b,box)))continue;occupied.push(b);group.append(text(label,dx,dy,'survey-caption'));break}
      group.addEventListener('click',()=>this.choose(g));group.addEventListener('keydown',event=>{if(event.key !== 'Enter' && event.key !== ' ')return;event.preventDefault();this.choose(g)})
      this.pins.append(group)
    }
  }
}
