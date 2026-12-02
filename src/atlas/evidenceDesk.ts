import './lens.css'
import './evidenceDesk.css'
import { attachLens, type LensController } from './lens.js'
import { objects, tracks, type Exhibit, type Material, type Face } from './objectCatalog'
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
  private comparing=false
  private compareLenses:LensController[]=[]
  disconnectedCallback(){for(const controller of this.compareLenses)controller.destroy();this.compareLenses=[];this.lens?.destroy();this.lens=null;this.comparing=false;this.watcher?.disconnect();this.watcher=null;if(this.audio){this.audio.pause();this.audio.removeAttribute('src');this.audio.load();this.audio=null}}
  connectedCallback(){if(!this.location)return;this.draw()}
  private draw(){
   this.disconnectedCallback();this.replaceChildren();this.dir='rtl';this.className='evidence-desk';this.dataset.evidenceDesk=this.location.id
   const object:Exhibit|undefined=objects[this.location.id];if(!object){this.append(tag('p','desk-note',this.location.observation));return}
   const loc=this.location, envelope=object.mode==='envelope'
   const header=tag('div','desk-header'),meta=tag('div','desk-ident'),serial=tag('span','desk-serial','مرفق '+num(loc.id.replace('ch','').replace('-p',' / ')))
   meta.append(tag('span','desk-edition','طاولة الفحص'),tag('strong','desk-title',loc.clue)); header.append(meta,serial)
   const stage=tag('div','desk-stage'),surface=tag('div','desk-surface');stage.tabIndex=0;stage.setAttribute('role','group');stage.setAttribute('aria-label','عدسة فحص '+loc.clue+'؛ كبّر بإصبعين أو بمفتاح زائد، وحرّك بالأسهم بعد التكبير.');stage.append(surface)
   let lens=attachLens(stage,surface);this.lens=lens
   const caption=tag('p','desk-caption'), status=tag('p','desk-note','');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.dataset.lensObservation=''
   const heading=tag('div','desk-plate-info'); const zoom=tag('output','desk-factor','١٠٠٪');zoom.setAttribute('aria-label','نسبة التكبير');zoom.setAttribute('aria-live','off');heading.append(caption,zoom)
   const tools=tag('div','desk-tools');tools.setAttribute('role','group');tools.setAttribute('aria-label','أدوات فحص الدليل');
   const plus=btn('in','＋',()=>{if(this.comparing)compareLenses[compareFace]?.zoomBy(1.5);else lens.zoomBy(1.5)}),minus=btn('out','−',()=>{if(this.comparing)compareLenses[compareFace]?.zoomBy(1/1.5);else lens.zoomBy(1/1.5)}),reset=btn('reset','ضبط',()=>{if(this.comparing)compareLenses[compareFace]?.reset();else lens.reset()});plus.setAttribute('aria-label','تكبير الدليل');minus.setAttribute('aria-label','تصغير الدليل');reset.setAttribute('aria-label','إعادة الدليل إلى حجمه ومكانه الأصليين')
   const compareButton=btn('compare','قارن الوشّين',()=>toggleCompare());compareButton.setAttribute('aria-pressed','false');compareButton.setAttribute('aria-label','فتح مقارنة الوشّين بعد قلب الدليل')
   const compareSwitch=tag('div','desk-compare-switch');compareSwitch.setAttribute('role','group');compareSwitch.setAttribute('aria-label','اختيار الوش المعروض على الموبايل')
   const frontSelect=btn('front','الوشّ',()=>selectCompareFace(false)),backSelect=btn('back','الضهر',()=>selectCompareFace(true));frontSelect.dataset.compareFace='front';backSelect.dataset.compareFace='back';frontSelect.setAttribute('aria-pressed','false');backSelect.setAttribute('aria-pressed','false');compareSwitch.append(frontSelect,backSelect)
   const flip=btn('flip',object.turn,()=>flipFace());flip.classList.add('desk-turn');flip.setAttribute('aria-pressed',String(this.back));tools.append(flip,plus,minus,reset)
   const compact=matchMedia('(max-width: 760px)').matches
   let currentImg:HTMLImageElement|undefined
   const compareImages:{front?:HTMLImageElement;back?:HTMLImageElement}={}
   let compareSurface:HTMLElement|undefined
   let compareFace:'front'|'back'=this.back?'back':'front'
   const compareLenses:{front?:LensController;back?:LensController}={}
   const compareUnsubs:{front?:()=>void;back?:()=>void}={}
   let compareState={scale:1,x:0,y:0}
   let syncingCompare=false

   const observation=(note:string)=>{status.textContent=note}
   const updateReadout=()=>{
    const s=this.comparing?compareState.scale:lens.getState().scale
    if(this.comparing){
     if(s>1){const active=compareImages[compareFace];promote(active,(compareFace==='back'?object.back:object.front).material);if(!compact){promote(compareImages.front,object.front.material);promote(compareImages.back,object.back.material)}}
    }else if(s>1&&currentImg){promote(currentImg,(this.back?object.back:object.front).material)}
    zoom.value=num(String(Math.round(s*100)))+'٪';minus.disabled=s<=1;plus.disabled=s>=4
   }
   const observeSurface=(target:HTMLElement)=>{this.watcher?.disconnect();this.watcher=new MutationObserver(updateReadout);this.watcher.observe(target,{attributes:true,attributeFilter:['data-lens-scale']});updateReadout()}
   const promote=(target:HTMLImageElement|undefined,material:Material)=>{
    if(!target||target.dataset.quality!=='preview'||target.dataset.material!==material)return
    target.dataset.quality='loading';const full=new Image();full.src=picture(material)
    void full.decode().then(()=>{if(target.isConnected&&target.dataset.material===material){target.src=full.src;target.dataset.quality='original'}}).catch(()=>{if(target.isConnected&&target.dataset.material===material)target.dataset.quality='preview'})
   }
   const applyState=(controller:LensController,state:{scale:number;x:number;y:number})=>controller.setState(state)
   const addMarks=(container:HTMLElement,side:Face)=>{
    if(side.marks?.length){const placard=tag('div','desk-ink');placard.dataset.kind=side.material;for(const mark of side.marks){const line=tag('bdi','',mark);if(/\d/.test(mark)&&!/[\u0600-\u06FF]/.test(mark))line.dir='ltr';placard.append(line)}container.append(placard)}
   }
   const addRoute=(container:HTMLElement,interactive:boolean)=>{
    const route=tag('div','desk-route');route.dir='ltr';route.setAttribute('role','group');route.setAttribute('aria-label','رسم توضيحي للرحلة بين طرفي القصاصة')
    if(interactive){const a=btn('station-07','07',()=>observation('الطرف 07 قبل رأس السهم.'));const b=btn('station-12','12',()=>observation('جنب 12 نقطة الحبر الزرقا.'));a.setAttribute('aria-label','افحص طرف 07');b.setAttribute('aria-label','افحص طرف 12');route.append(a,tag('span','desk-track','→'),b)}
    else {route.append(tag('span','desk-route-stop','07'),tag('span','desk-track','→'),tag('span','desk-route-stop','12'))}
    container.append(route)
   }
   const renderCompareFace=(container:HTMLElement,side:Face,face:'front'|'back')=>{
    container.replaceChildren();container.className='desk-compare-face';container.dataset.face=face;container.setAttribute('role','group');container.setAttribute('aria-label',side.name)
    const inner=tag('div','desk-compare-face-surface');container.append(tag('span','desk-compare-face-label',face==='front'?'الوشّ':'الضهر'),inner)
    const img=tag('img','desk-image');img.decoding='async';img.width=960;img.height=640;img.dataset.material=side.material;img.dataset.quality=compact?'preview':'original';img.src=compact?preview(side.material,'desk'):picture(side.material);img.alt=side.name;img.draggable=false;img.addEventListener('error',()=>{if(img.dataset.quality==='preview'){img.dataset.quality='original';img.src=picture(side.material)}},{once:true});compareImages[face]=img;inner.append(img);addMarks(inner,side);if(object.mode==='map'&&face==='back')addRoute(inner,false)
   }
   const unmountCompareLens=(face:'front'|'back')=>{compareUnsubs[face]?.();delete compareUnsubs[face];const controller=compareLenses[face];if(controller){controller.destroy();this.compareLenses=this.compareLenses.filter(item=>item!==controller)}delete compareLenses[face]}
   const mountCompareLens=(face:'front'|'back')=>{const panel=compareSurface?.querySelector<HTMLElement>(`.desk-compare-face[data-face="${face}"]`),inner=panel?.querySelector<HTMLElement>('.desk-compare-face-surface');if(!panel||!inner)return;const controller=attachLens(panel,inner);compareLenses[face]=controller;this.compareLenses.push(controller);compareUnsubs[face]=controller.subscribe(state=>{compareState=state;if(!syncingCompare){syncingCompare=true;for(const other of (['front','back'] as const)){if(other!==face)compareLenses[other]?.setState(state)}syncingCompare=false}updateReadout()})}
   const unmountAllCompareLenses=()=>{unmountCompareLens('front');unmountCompareLens('back')}
   const selectCompareFace=(back:boolean)=>{
    compareFace=back?'back':'front';this.back=back;for(const panel of compareSurface?.querySelectorAll<HTMLElement>('.desk-compare-face')??[])panel.classList.toggle('is-mobile-active',panel.dataset.face===compareFace)
    if(this.comparing&&compact){unmountAllCompareLenses();mountCompareLens(compareFace);compareLenses[compareFace]?.setState(compareState)}
    frontSelect.setAttribute('aria-pressed',String(!back));backSelect.setAttribute('aria-pressed',String(back));caption.textContent=compact?(back?object.back.name:object.front.name):'الوشّين جنب بعض بنفس التكبير';flip.setAttribute('aria-pressed',String(back))
   }
   const enterCompare=()=>{
    if(this.comparing)return
    const state=lens.getState();compareState=state;this.comparing=true;compareFace=this.back?'back':'front';lens.destroy();this.lens=null;stage.replaceChildren();stage.tabIndex=-1;stage.dataset.compare='true';stage.setAttribute('aria-label','مقارنة الوشّين؛ كل وش في نافذة مستقلة بنفس التكبير والتحريك.');compareSurface=tag('div','desk-surface desk-compare-surface');const front=tag('div'),back=tag('div');renderCompareFace(front,object.front,'front');renderCompareFace(back,object.back,'back');compareSurface.append(front,back);stage.append(compareSurface);for(const panel of compareSurface.querySelectorAll<HTMLElement>('.desk-compare-face'))panel.classList.toggle('is-mobile-active',panel.dataset.face===compareFace);if(compact)mountCompareLens(compareFace);else{mountCompareLens('front');mountCompareLens('back')}for(const controller of Object.values(compareLenses))if(controller)applyState(controller,state);tools.append(compareSwitch);flip.hidden=true;compareButton.textContent='اخرج من المقارنة';compareButton.setAttribute('aria-label','الخروج من مقارنة الوشّين والرجوع للفحص المفرد');compareButton.setAttribute('aria-pressed','true');this.dataset.compare='true';selectCompareFace(compareFace==='back');caption.textContent=compact?(compareFace==='back'?object.back.name:object.front.name):'الوشّين جنب بعض بنفس التكبير';updateReadout()
   }
   const exitCompare=()=>{
    if(!this.comparing)return
    const state=compareState;this.comparing=false;unmountAllCompareLenses();compareSurface=undefined;stage.replaceChildren(surface);stage.tabIndex=0;stage.removeAttribute('data-compare');stage.setAttribute('aria-label','عدسة فحص '+loc.clue+'؛ كبّر بإصبعين أو بمفتاح زائد، وحرّك بالأسهم بعد التكبير.');this.back=compareFace==='back';currentImg=undefined;renderFace();lens=attachLens(stage,surface);this.lens=lens;applyState(lens,state);compareSwitch.remove();flip.hidden=false;compareButton.textContent='قارن الوشّين';compareButton.setAttribute('aria-label','فتح مقارنة الوشّين بعد قلب الدليل');compareButton.setAttribute('aria-pressed','false');delete this.dataset.compare;observeSurface(surface);status.textContent=this.back?object.back.name:object.front.name
   }
   function toggleCompare(){if(!compareButton.isConnected)return;if((compareButton.getAttribute('aria-pressed')??'false')==='true')exitCompare();else enterCompare()}
   const flipFace=()=>{
    if(this.comparing)return
    this.back=!this.back;lens.reset();renderFace();status.textContent=this.back?object.back.name:object.front.name
    if(!compareButton.isConnected)tools.append(compareButton)
   }
   const renderFace=()=>{
    const side=this.back?object.back:object.front;this.dataset.face=this.back?'back':'front';surface.replaceChildren();currentImg=tag('img','desk-image');currentImg.decoding='async';currentImg.width=960;currentImg.height=640;currentImg.dataset.material=side.material;currentImg.dataset.quality=compact?'preview':'original';currentImg.src=compact?preview(side.material,'desk'):picture(side.material);currentImg.alt=side.name;currentImg.draggable=false;currentImg.addEventListener('error',()=>{if(currentImg?.dataset.quality==='preview'){currentImg.dataset.quality='original';currentImg.src=picture(side.material)}},{once:true});surface.append(currentImg);addMarks(surface,side);caption.textContent=side.name;flip.textContent=this.back?object.restore:object.turn;flip.setAttribute('aria-pressed',String(this.back));if(envelope){for(const [name,x,y,note] of (this.back?backSpots:frontSpots)){const spot=btn('spot','',()=>observation(note));spot.className='desk-hotspot';spot.dataset.lensHotspot=name;spot.style.left=x+'%';spot.style.top=y+'%';spot.setAttribute('aria-label','افحص '+name);surface.append(spot)}}if(object.mode==='map'&&this.back)addRoute(surface,true);observeSurface(surface)
   };renderFace();this.append(header,stage,heading,tools)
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
