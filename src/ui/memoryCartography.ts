import { svg } from './dom'

// Local tangent plane for the archive's approximate coordinates (east right, north up).
export const world = (lat: number, lng: number) => ({ x: (lng - 29.9) * 4280, y: (31.2 - lat) * 5000 })
type LL = [number, number]
function path(coords: LL[]) { return coords.map(([lat, lng], i) => { const {x,y}=world(lat,lng); return `${i?'L':'M'}${x.toFixed(1)} ${y.toFixed(1)}` }).join(' ') }
// Simplified context, not street or survey geometry. Street-level detail lives in a separate layer.
const shore: LL[] = [[31.12,29.69],[31.148,29.76],[31.171,29.80],[31.192,29.847],[31.205,29.866],[31.215,29.878],[31.213,29.885],[31.208,29.888],[31.205,29.893],[31.203,29.900],[31.2098,29.909],[31.218,29.923],[31.225,29.936],[31.2348,29.949],[31.239,29.954],[31.239,29.958],[31.2468,29.969],[31.253,29.975],[31.260,29.989],[31.27,30],[31.287,30.009],[31.294,30.015],[31.296,30.029],[31.30,30.055],[31.32,30.09],[31.4,30.22]]
const canal: LL[] = [[31.136,29.82],[31.162,29.863],[31.177,29.89],[31.185,29.915],[31.192,29.941],[31.189,29.958],[31.188,29.97],[31.177,29.994],[31.173,30.021],[31.167,30.045],[31.167,30.09],[31.17,30.19]]
const rail: LL[] = [[31.168,29.863],[31.178,29.886],[31.188,29.902],[31.197,29.913],[31.208,29.927],[31.217,29.942],[31.222,29.960],[31.237,29.987],[31.251,30.001],[31.28,30.026],[31.29,30.063]]
function pattern(id:string, size:number, marks:string, rotate=0) { const p=svg('pattern',{id,patternUnits:'userSpaceOnUse',width:size,height:size,patternTransform:`rotate(${rotate})`});p.append(svg('path',{d:marks,fill:'none',stroke:id==='survey-sea-lines'?'#548c89':id==='survey-blocks'?'#957e67':'#81946c','stroke-width':id==='survey-sea-lines'?1.5:2}));return p }
export function archivePlate(): SVGGElement {
  const plate=svg('g',{'aria-hidden':'true',class:'survey-plate'}), defs=svg('defs',{})
  const land=path(shore)+' L9000 -5000 L9000 9000 L-9000 9000 L-9000 5000 Z'
  const clip=svg('clipPath',{id:'survey-coast-mask'});clip.append(svg('path',{d:land}));defs.append(clip,pattern('survey-sea-lines',24,'M-4 13 Q2 10 8 13 T20 13 T32 13'),pattern('survey-fields',44,'M0 0 V44 M4 0 V44 M0 10 H44 M22 10 V44',29),pattern('survey-blocks',19,'M1 1 H16 V8 H1 Z M1 11 H9 V16 H1 Z M12 10 H17 V17 H12 Z',-31));plate.append(defs)
  plate.append(svg('rect',{x:-2400,y:-2400,width:5200,height:4800,fill:'#70a7a2'}),svg('rect',{x:-2400,y:-2400,width:5200,height:4800,fill:'url(#survey-sea-lines)',color:'#427f7d',opacity:.57}))
  for(const offset of [-30,-17,-7]) plate.append(svg('path',{d:path(shore),transform:`translate(0 ${offset})`,fill:'none',stroke:'#bbd4c1','stroke-width':1.5,opacity:.66}))
  plate.append(svg('path',{d:land,fill:'#e2d4ac',stroke:'#465e56','stroke-width':2.2}))
  const terrain=svg('g',{'clip-path':'url(#survey-coast-mask)'})
  const field=path([[31.172,29.84],[31.179,29.891],[31.181,29.945],[31.178,29.97],[31.175,30.05],[31.21,30.14],[31.30,30.50],[30.25,30.71],[30.25,29.00]])+' Z'
  terrain.append(svg('path',{d:field,fill:'#c8cc99'}),svg('path',{d:field,fill:'url(#survey-fields)',color:'#75866c',opacity:.55}))
  const belt=path(shore)+' '+path([...canal].reverse()).replace(/^M/,'L')+' Z'
  terrain.append(svg('path',{d:belt,fill:'#dec8a6'}),svg('path',{d:belt,fill:'url(#survey-blocks)',color:'#9a8368',opacity:.51}))
  const road=(coords:LL[],color:string,width:number,dash?:string)=>terrain.append(svg('path',{d:path(coords),fill:'none',stroke:color,'stroke-width':width,'stroke-linecap':'round','stroke-linejoin':'round',...(dash?{'stroke-dasharray':dash}:{})}))
  road(canal,'#a09e78',10);road(canal,'#649d99',6);road(rail,'#8b5948',3);road(rail,'#e9d6ac',1.6,'5 7')
  const lane:LL[]=[[31.017,29.835],[31.10,29.90],[31.122,29.938],[31.148,29.98],[31.151,30.005],[31.168,30.031],[31.19,30.07]];road(lane,'#ae9676',7);road(lane,'#f1dfb6',4)
  road([[31.147,29.978],[31.135,30.003],[31.128,30.019],[31.126,30.05]],'#8eac9a',3)
  plate.append(terrain);return plate
}
