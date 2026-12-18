// CAD roof plans can contain overlapping surfaces. Recover the exported
// closed loops, never the cells from flattening all intersections in plan.
import {drawingScale, linesOn} from './cad-measurements.mjs';
import {FT, validPolygon} from './geometry.mjs';

const direction={East:[1,0],West:[-1,0],North:[0,1],South:[0,-1]};
const same=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)<.01; // displayed points
const key=p=>Math.round(p.x*100)+','+Math.round(p.y*100);
const midpoint=(p,q)=>({x:(p.x+q.x)/2,y:(p.y+q.y)/2});
function signedArea(ring) {
  return ring.reduce((sum,p,i)=>{
    const q=ring[(i+1)%ring.length];
    return sum+p.x*q.y-p.y*q.x;
  },0)/2;
}

function inside(ring,p) {
  let odd=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[j],b=ring[i];
    if((a.y>p.y)!==(b.y>p.y) && p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)odd=!odd;
  }
  return odd;
}

// The stroke value only separates drawing layers. No particular ink,
// paper origin, sheet number or building size is expected.
function indexPaths(paths) {
  const layers=new Map(),ends=new Map(),segments=[];
  for(const path of paths){
    if(segments.length+path.length>120000)return null;
    const layer=path.color??'';
    if(!layers.has(layer))layers.set(layer,[]);
    for(let i=1;i<path.length;i++){
      const p=path[i-1],q=path[i];
      if(![p.x,p.y,q.x,q.y].every(Number.isFinite))return null;
      if(same(p,q))continue;
      const length=Math.hypot(q.x-p.x,q.y-p.y);
      const edge={p,q,length,layer};
      segments.push(edge);
      layers.get(layer).push(edge);
      for(const point of [p,q]){
        const k=key(point);
        if(!ends.has(k))ends.set(k,[]);
        ends.get(k).push(edge);
      }
    }
  }
  return {layers,ends,segments};
}

// Both wings must point back along the shaft, on opposite sides. This
// distinguishes a pitch arrow from nearby dimension or hatch lines.
function arrowHead({p,q,length,layer},tip,ends) {
  const tail=p===tip?q:p;
  const ux=(tail.x-tip.x)/length,uy=(tail.y-tip.y)/length;
  const adjacent=ends.get(key(tip));
  if(adjacent.length>40)return false;
  const wings=[];
  for(const edge of adjacent){
    if(edge.layer!==layer || edge.length<length*.025 || edge.length>length*.4)continue;
    const end=same(edge.p,tip)?edge.q:edge.p;
    const dx=end.x-tip.x,dy=end.y-tip.y;
    const back=dx*ux+dy*uy,across=dx*uy-dy*ux;
    if(back<=0 || Math.abs(across)<.15*back || Math.abs(across)>1.5*back)continue;
    if(wings.some(w=>w.across*across<0 && Math.abs(w.across+across)<.3*back && Math.abs(w.back-back)<.3*back))return true;
    wings.push({back,across});
  }
  return false;
}

function readArrow({segments,ends},label) {
  const {axis,x,y,height,right,pitch}=label;
  const size=right-x;
  if(!(size>0))return null;
  const horizontal=axis==='x';
  const cx=horizontal?x+size/2:x;
  const found=[];
  for(const edge of segments) {
    const {p,q,length}=edge;
    if(length<size || length>size*6 || Math.abs(horizontal?p.y-q.y:p.x-q.x)>.1)continue;
    const center=midpoint(p,q);
    const yOffset=horizontal?center.y-y:Math.abs(center.y-y)-size/2;
    if(Math.hypot(cx-center.x,yOffset)>height*1.6)continue;
    const first=arrowHead(edge,p,ends),last=arrowHead(edge,q,ends);
    if(first===last)continue;
    const tip=first?p:q;
    const side=horizontal?(tip.x>center.x?'East':'West'):(tip.y>center.y?'South':'North');
    found.push({center,side,pitch,shaft:[midpoint(p,center),midpoint(q,center)]});
  }
  return found.length===1?found[0]:null;
}

// Some exporters emit each contour as consecutive individual strokes,
// reversing individual segments. Follow only consecutive touching ends.
// This keeps coincident valleys from joining unrelated roof levels.
function trace(edges,i,reverse) {
  const first=edges[i];
  const ring=reverse?[first.q,first.p]:[first.p,first.q];
  for(let j=i+1;j<edges.length && ring.length<=128;j++){
    const {p,q}=edges[j],last=ring.at(-1);
    const next=same(p,last)?q:same(q,last)?p:null;
    if(!next)return null;
    if(same(next,ring[0]))return ring.length>=3?{ring,next:j+1}:null;
    ring.push(next);
  }
  return null;
}

function layerContours(edges,markers,scale) {
  const matched=[],unmarked=[];
  const used=new Set();
  for(let i=0;i<edges.length;){
    const walk=trace(edges,i,false)||trace(edges,i,true);
    if(!walk){i++;continue;}
    const {ring,next}=walk;
    i=next;
    if(Math.abs(signedArea(ring))<scale*scale)continue; // one square foot
    const tags=markers.filter(m=>inside(ring,m.center) && m.shaft.every(p=>inside(ring,p)));
    if(!tags.length){unmarked.push(ring);continue;}
    const [{side,pitch}]=tags;
    if(tags.some(m=>used.has(m)||m.side!==side||m.pitch!==pitch))return null;
    for(const m of tags)used.add(m);
    matched.push({side,pitch,ring});
  }
  if(used.size!==markers.length || matched.length<2 || matched.length>96)return null;
  return {matched,unmarked};
}

// Collapse only sub-half-inch drafting differences between ordinates.
// Keeping the most frequent ordinate makes shared ridges coincide. Any
// resulting invalid ring rejects the candidate instead of dropping a face.
function ordinates(all,key,scale) {
  const counts=new Map();
  for(const p of all)counts.set(p[key],(counts.get(p[key])||0)+1);
  const sorted=[...counts.keys()].sort((a,b)=>a-b),coords=new Map();
  for(let i=0;i<sorted.length;){
    let end=i+1,best=sorted[i];
    while(end<sorted.length && sorted[end]-sorted[i]<=scale/24){
      if(counts.get(sorted[end])>counts.get(best))best=sorted[end];
      end++;
    }
    while(i<end)coords.set(sorted[i++],best);
  }
  return coords;
}

function simplify(points) {
  let changed=true;
  while(changed && points.length>=3){
    changed=false;
    for(let i=0;i<points.length;i++){
      const a=points[(i+points.length-1)%points.length],b=points[i],c=points[(i+1)%points.length];
      const dx=b.x-a.x,dy=b.y-a.y;
      const det=dx*(c.y-b.y)-dy*(c.x-b.x);
      if(Math.abs(det)<1e-7 && dx*(c.x-b.x)+dy*(c.y-b.y)>=0){
        points.splice(i,1);changed=true;break;
      }
    }
  }
  if(signedArea(points)<0)points.reverse();
  return points;
}

// A ridge may run all the way down one plane and only partway down
// the other. Split truly collinear overlaps at the common ends so trim
// processing sees an identical shared edge, not two different lengths.
function splitShared(planes){
  const segments=planes.flatMap(plane=>plane.points.map((p,i)=>({p,q:plane.points[(i+1)%plane.points.length],plane})));
  for(const plane of planes){
    const out=[];
    for(const {p:a,q:b,plane:owner} of segments){
      if(owner!==plane)continue;
      out.push(a);
      const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
      if(len<.2)continue;
      const cuts=new Map();
      for(const {p,q,plane:other} of segments){
        if(other===plane || dx*(q.x-p.x)+dy*(q.y-p.y)>=0)continue;
        if(Math.abs(dx*(q.y-p.y)-dy*(q.x-p.x))>1e-6 || Math.abs(dx*(p.y-a.y)-dy*(p.x-a.x))>1e-6)continue;
        for(const point of [p,q]){
          const d=(dx*(point.x-a.x)+dy*(point.y-a.y))/len;
          if(d>.1 && d<len-.1)cuts.set(d,point);
        }
      }
      for(const d of [...cuts.keys()].sort((a,b)=>a-b))out.push({...cuts.get(d)});
      if(out.length>128)return false;
    }
    plane.points=out;
  }
  return true;
}

function edgeType(plane,i,planes) {
  const {points,side}=plane;
  const a=points[i],b=points[(i+1)%points.length];
  const [x,y]=direction[side],dx=b.x-a.x,dy=b.y-a.y;
  // CCW loop, so (dy,-dx) points outside. A diagonal that collects
  // runoff is a valley and one that sheds it is a hip.
  const flow=dy*x-dx*y;
  if(Math.abs(flow)<1e-6)return 'Rake';
  if(Math.abs(dx*x+dy*y)>1e-6)return flow>0?'Valley':'Hip';
  if(flow>0)return 'Eave';
  const ridge=planes.some(other=>{
    const [u,v]=direction[other.side];
    if(u!==-x || v!==-y)return false;
    return other.points.some((p,j)=>{
      const q=other.points[(j+1)%other.points.length];
      if(x!==0 && (p.x!==a.x || q.x!==a.x))return false;
      if(y!==0 && (p.y!==a.y || q.y!==a.y))return false;
      const axis=x?'y':'x';
      return Math.min(Math.max(a[axis],b[axis]),Math.max(p[axis],q[axis]))>
        Math.max(Math.min(a[axis],b[axis]),Math.min(p[axis],q[axis]));
    });
  });
  return ridge?'Ridge':'Flashing';
}

function assemble({matched,unmarked},scale,number){
  const all=matched.flatMap(m=>m.ring);
  if(all.length>2500)return null;
  const left=Math.min(...all.map(p=>p.x)),bottom=Math.max(...all.map(p=>p.y));
  const right=Math.max(...all.map(p=>p.x)),top=Math.min(...all.map(p=>p.y));
  const xs=ordinates(all,'x',scale),ys=ordinates(all,'y',scale);
  const planes=[];
  for(const {side,pitch,ring} of matched){
    const points=simplify(ring.map(p=>({x:(xs.get(p.x)-left)/scale,y:(bottom-ys.get(p.y))/scale})));
    if(points.length<3 || new Set(points.map(key)).size!==points.length)return null;
    planes.push({points,side,pitch});
  }
  if(!splitShared(planes) || planes.some(face=>!validPolygon(face.points.map(p=>({x:p.x*FT,y:p.y*FT})))))return null;
  for(const p of planes)p.edges=p.points.map((_,i)=>edgeType(p,i,planes));
  const extras=unmarked.filter(ring=>ring.every(p=>p.x>=left && p.x<=right && p.y>=top && p.y<=bottom));
  const notes=['Roof plan page '+number+' shows '+planes.length+' sloped faces. Check the scaled outlines, edge types, height changes and overlaps.'];
  if(extras.length)notes.push('Excluded '+extras.length+' additional closed outlines without confirmed slope arrows. Check small returns and flashing.');
  return {planes,notes,bounds:{left,bottom,scale,number}};
}

export async function readRoofNetwork(doc) {
  if(typeof doc.paths!=='function')return null;
  const sheets=[];
  for(const page of doc.pages){
    const lines=linesOn(page);
    if(!lines.some(l=>/^ROOF PLAN$/.test(l.text)))continue;
    const scale=drawingScale(lines);
    if(!scale)continue;
    const labels=[];
    for(const l of lines){
      const m=/^(\d+(?:\.\d+)?)\s*[:/]\s*12$/.exec(l.text);
      if(m && +m[1]>0 && +m[1]<=24)labels.push({...l,pitch:+m[1]});
    }
    if(labels.length>=2 && labels.length<=128)sheets.push({labels,scale,number:page.number});
  }
  if(sheets.length!==1)return null;
  const [{labels,scale,number}]=sheets;
  const index=indexPaths(await doc.paths(number));
  if(!index)return null;
  const markers=labels.map(l=>readArrow(index,l));
  if(markers.some(m=>!m))return null;
  const candidates=[];
  for(const edges of index.layers.values()){
    if(edges.length<6)continue;
    const contours=layerContours(edges,markers,scale);
    if(contours)candidates.push(contours);
  }
  return candidates.length===1?assemble(candidates[0],scale,number):null;
}

