import './lens.css'
import './evidenceDesk.css'
import { attachLens, type LensController } from './lens.js'
import { objects, tracks, type Exhibit, type Material } from './objectCatalog'
import type { AtlasLocation } from './types'

const assets = import.meta.glob<string>('./objects/*.{webp,mp3}', {eager:true, query:'?url', import:'default'})
const previews = import.meta.glob<string>('./object-preview/*.webp', {eager:true, query:'?url', import:'default'})
const picture=(material:Material)=>assets[`./objects/${material}.webp`]
const preview=(material:Material,size:'card'|'desk')=>previews[`./object-preview/${material}-${size}.webp`] ?? picture(material)
export const evidenceThumb=(location:AtlasLocation):string|undefined=>objects[location.id] ? preview(objects[location.id].front.material,'card') : undefined
const tag=<K extends keyof HTMLElementTagNameMap>(name:K,cl='',text=''):HTMLElementTagNameMap[K]=>{ const e=document.createElement(name); if(cl)e.className=cl; if(text)e.textContent=text; return e }
const btn=(name:string,label:string,fn:()=>void)=>{const b=tag('button','desk-button',label);b.type='button';b.dataset.lensAction=name;b.addEventListener('click',fn);return b}
const num=(v:string)=>v.replace(/\d/g,x=>'٠١٢٣٤٥٦٧٨٩'[Number(x)])
type Spot=readonly [string,number,number,string]
const frontSpots:Spot[]=[['الخيط',46,49,'الخيط ملفوف على جسم الظرف تلات لفّات.'],['الركن',77,24,'طرف الورق نفسه ناقص منه حتّة مثلثة.'],['الحافة',66,74,'على الحافة بالقلم الأزرق: «دوّر على الكعب».']]
const backSpots:Spot[]=[['العقدة',36,50,'هنا طرف الخيط مربوط في اللفّات.'],['الركن',23,24,'لما قلبت الظرف، نفس الفراغ بقى ناحية الشمال.'],['أثر الميّة',21,60,'البلل سايب حافة غامقة على جنب الورق.']]
const threads=[['الأزرق','خيط أزرق متصل بيرسم خطّ السير.'],['الطوبي','أربع علامات طوبي على المحطات.'],['النيلي','النيلي متكرر جنب خانات أسامي الركّاب.']] as const

// Register on first use rather than during module evaluation (SSR, tests and old saves remain independent).
interface DeskElement extends HTMLElement { location:AtlasLocation }
function register():void {
 if(customElements.get('field-evidence-desk'))return
 class Desk extends HTMLElement {
  location!:AtlasLocation
  private lens:LensController|null=null
  private audio:HTMLAudioElement|null=null
  private watcher:MutationObserver|null=null
  private back=false
  disconnectedCallback(){this.lens?.destroy();this.lens=null;this.watcher?.disconnect();this.watcher=null;if(this.audio){this.audio.pause();this.audio.removeAttribute('src');this.audio.load();this.audio=null}}
  connectedCallback(){if(!this.location)return;this.draw()}
  private draw(){
   this.disconnectedCallback();this.replaceChildren();this.dir='rtl';this.className='evidence-desk';this.dataset.evidenceDesk=this.location.id
   const object:Exhibit|undefined=objects[this.location.id];if(!object){this.append(tag('p','desk-note',this.location.observation));return}
   const loc=this.location, envelope=object.mode==='envelope'
   const header=tag('div','desk-header'),meta=tag('div','desk-ident'),serial=tag('span','desk-serial','مرفق '+num(loc.id.replace('ch','').replace('-p',' / ')))
   meta.append(tag('span','desk-edition','طاولة الفحص'),tag('strong','desk-title',loc.clue)); header.append(meta,serial)
   const stage=tag('div','desk-stage'),surface=tag('div','desk-surface');stage.tabIndex=0;stage.setAttribute('role','group');stage.setAttribute('aria-label','عدسة فحص '+loc.clue+'؛ كبّر بإصبعين أو بمفتاح زائد، وحرّك بالأسهم بعد التكبير.');stage.append(surface)
   const lens=attachLens(stage,surface);this.lens=lens
   const caption=tag('p','desk-caption'), status=tag('p','desk-note','');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.dataset.lensObservation=''
   const heading=tag('div','desk-plate-info'); const zoom=tag('output','desk-factor','١٠٠٪');zoom.setAttribute('aria-label','نسبة التكبير');zoom.setAttribute('aria-live','off');heading.append(caption,zoom)
   const tools=tag('div','desk-tools');tools.setAttribute('role','group');tools.setAttribute('aria-label','أدوات فحص الدليل');
   const plus=btn('in','＋',()=>lens.zoomBy(1.5)),minus=btn('out','−',()=>lens.zoomBy(1/1.5)),reset=btn('reset','ضبط',()=>lens.reset());plus.setAttribute('aria-label','تكبير الدليل');minus.setAttribute('aria-label','تصغير الدليل');reset.setAttribute('aria-label','إعادة الدليل إلى حجمه ومكانه الأصليين');
   const flip=btn('flip',object.turn,()=>{this.back=!this.back;lens.reset();renderFace();status.textContent=this.back?object.back.name:object.front.name});flip.classList.add('desk-turn');flip.setAttribute('aria-pressed',String(this.back));tools.append(flip,plus,minus,reset)
   const compact=matchMedia('(max-width: 760px)').matches
   let currentImg:HTMLImageElement|undefined
   const redrawZoom=()=>{const s=lens.getState().scale;
    if(s>1&&currentImg?.dataset.quality==='preview'){
     // Keep the displayed preview until the original has decoded; never switch a stale face.
     const target=currentImg,material=(this.back?object.back:object.front).material,full=new Image();target.dataset.quality='loading';full.src=picture(material);
     void full.decode().then(()=>{if(target.isConnected&&currentImg===target){target.src=full.src;target.dataset.quality='original'}}).catch(()=>{if(target===currentImg){target.dataset.quality='preview'}})
    }
    zoom.value=num(String(Math.round(s*100)))+'٪';minus.disabled=s<=1;plus.disabled=s>=4};this.watcher=new MutationObserver(redrawZoom);this.watcher.observe(surface,{attributes:true,attributeFilter:['data-lens-scale']});redrawZoom()
   const observation=(note:string)=>{status.textContent=note}
   const renderFace=()=>{
    const side=this.back?object.back:object.front;this.dataset.face=this.back?'back':'front';surface.replaceChildren(); const img=tag('img','desk-image');currentImg=img;img.decoding='async';img.width=960;img.height=640;img.dataset.quality=compact?'preview':'original';img.src=compact?preview(side.material,'desk'):picture(side.material);img.alt=side.name;img.draggable=false;img.addEventListener('error',()=>{if(img.dataset.quality==='preview'){img.dataset.quality='original';img.src=picture(side.material)}},{once:true});surface.append(img);caption.textContent=side.name;flip.textContent=this.back?object.restore:object.turn;flip.setAttribute('aria-pressed',String(this.back));
    if(side.marks?.length && !(object.mode==='map'&&this.back)){
     const placard=tag('div','desk-ink');placard.dataset.kind=side.material;for(const mark of side.marks){const line=tag('bdi','',mark);if(/\d/.test(mark)&&!/[\u0600-\u06FF]/.test(mark))line.dir='ltr';placard.append(line)}surface.append(placard)
    }
    if(envelope){for(const [name,x,y,note] of (this.back?backSpots:frontSpots)){const spot=btn('spot','',()=>observation(note));spot.className='desk-hotspot';spot.dataset.lensHotspot=name;spot.style.left=x+'%';spot.style.top=y+'%';spot.setAttribute('aria-label','افحص '+name);surface.append(spot)}}
    if(object.mode==='map'&&this.back){const route=tag('div','desk-route');route.dir='ltr';route.setAttribute('role','group');route.setAttribute('aria-label','رسم توضيحي للرحلة بين طرفي القصاصة');const a=btn('station-07','07',()=>observation('الطرف 07 قبل رأس السهم.'));const b=btn('station-12','12',()=>observation('جنب 12 نقطة الحبر الزرقا.'));a.setAttribute('aria-label','افحص طرف 07');b.setAttribute('aria-label','افحص طرف 12');route.append(a,tag('span','desk-track','→'),b);surface.append(route)}
   };renderFace();
   this.append(header,stage,heading,tools)
   if(object.mode==='threads'){const palette=tag('div','desk-palette');palette.setAttribute('role','group');palette.setAttribute('aria-label','افحص ألوان النسيج');threads.forEach(([color,text],i)=>{const b=btn('strand-'+i,color,()=>observation(text));b.style.setProperty('--strand',['#5088a2','#ac6157','#6e669a'][i]);palette.append(b)});this.append(palette)}
   const help=tag('p','desk-help',envelope?'المس أي تفصيلة على الظرف. افتح بصباعين عشان تكبّر، واسحب عشان تحرّك.':'كبّر بصباعين أو بزرّ ＋، واسحب بعد التكبير.');this.append(help,status)
   if(object.recording){const track=object.recording;const section=tag('section','desk-recording');section.append(tag('strong','','اسمع الشريط'));const audio=tag('audio','desk-player');audio.controls=true;audio.preload='none';audio.src=assets[`./objects/${track}.mp3`];audio.setAttribute('aria-label',loc.clue);audio.addEventListener('error',()=>{if(this.isConnected&&audio.hasAttribute('src'))observation('الصوت مش متاح دلوقتي. التفريغ المكتوب تحت المشغّل فيه نفس المقطع.')});this.audio=audio;const transcript=tag('details','desk-details');transcript.append(tag('summary','',tracks[track].caption),tag('p','',tracks[track].text));section.append(audio,transcript);this.append(section)}
   const description=tag('details','desk-details');description.dataset.evidenceDescription='';description.append(tag('summary','','وصف الدليل'),tag('p','',loc.observation));this.append(description)
  }
 }
 customElements.define('field-evidence-desk',Desk)
}
export function createDesk(location:AtlasLocation):HTMLElement {
 register();const el=document.createElement('field-evidence-desk') as DeskElement;el.location=location;return el
}
