import assert from 'node:assert/strict';
import {readRoofNetwork} from './dist/roof-network.mjs';
import {FT,area,unproject,summarize} from './dist/geometry.mjs';
import {createProjectState} from './dist/project.mjs';

// Build independent paper-space fixtures with a cross gable, a lower
// overlapping porch and four arrow directions. Coordinates below are feet.
const line=(text,x=20,y=20,axis='x',right=x+18)=>({text,x,y,right,height:6,axis});
function example({scale=9,left=110,bottom=760,ink='#391bce',page=6,whole=false,
                  reverseTags=false,omit=false,extra=false,conflict=false,bow=false,short=false}={}){
  const lines=[line('Roof Plan'),line('1/'+(72/scale)+'" = 1\'-0"')];
  const paths=[];
  const point=([x,y])=>({x:left+scale*x,y:bottom-scale*y});
  const add=(vertices,color=ink)=>{
    const path=vertices.map(point);
    if(color)path.color=color;
    paths.push(path);
  };
  function contour(vertices) {
    if(whole){add([...vertices,vertices[0]]);return;}
    vertices.forEach((p,i)=>{
      const q=vertices[(i+1)%vertices.length];
      add(i%2?[p,q]:[q,p]);
    });
  }
  function arrow(x,y,dx,dy,pitch,missingWing=false){
    const p=point([x,y]),c=ink?'#ea2c85':'';
    const tag=pitch+' : 12';
    lines.push(dx?line(tag,p.x-9,p.y-2):line(tag,p.x-2,p.y+(reverseTags?-9:9),'y'));
    const offset=(length,cross=0)=>[x+length*dx+cross*dy,y+length*dy-cross*dx];
    add([offset(1.5),offset(-1.5)],c);
    add([offset(1.5),offset(1.2,.14)],c);
    if(!missingWing)add([offset(1.2,-.14),offset(1.5)],c);
  }
  contour([[0,16],[44,16],[44,32],[29,32],[22,24],[15,32],[0,32]]);
  contour([[0,0],[0,16],[44,16],[44,0]]);
  contour([[22,24],[29,32],[29,45],[22,45]]);
  const end=short?41:45;
  contour([[15,32],[22,24],[22,end],[15,end]]);
  contour(bow?[[4,-7],[40,-7],[4,0],[40,1],[24,1]]:[[4,-7],[40,-7],[40,1],[4,1]]);
  if(extra)contour([[2,2],[4,2],[4,3],[2,3]]);
  arrow(6,24,0,1,7);
  arrow(12,8,0,-1,7);
  arrow(25.5,37,1,0,8);
  arrow(18.5,37,-1,0,8);
  arrow(22,-3,0,-1,3,omit);
  if(conflict)arrow(12,24,0,-1,4);
  const pages=[{number:1,lines:[line('ROOF PLAN')]},{number:page,lines}];
  return {pages,vectors:paths,paths:async n=>{assert.equal(n,page);return paths;}};
}

const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-5,x+' vs '+y);
for(const cfg of [{},{scale:18,left:44,bottom:1111,ink:'',page:3,whole:true,reverseTags:true}]){
  const plan=await readRoofNetwork(example(cfg));
  assert.deepEqual(plan.bounds,{left:cfg.left??110,bottom:(cfg.bottom??760)+(cfg.scale??9)*7,scale:cfg.scale??9,number:cfg.page??6});
  assert.deepEqual(plan.planes.map(p=>[p.pitch,p.side]),[[7,'North'],[7,'South'],[8,'East'],[8,'West'],[3,'South']]);
  const [north,south,east,west,porch]=plan.planes;
  near(area(north.points),44*16-14*8/2);
  near(area(south.points),44*16);
  near(area(west.points),area(east.points));
  near(area(porch.points),36*8);
  assert.equal(north.edges.filter(e=>e==='Valley').length,2);
  assert.ok(east.edges.includes('Valley') && west.edges.includes('Ridge'));
  assert.ok(porch.edges.includes('Flashing') && porch.edges.includes('Eave'));
  const {origin,settings}=createProjectState();
  const faces=plan.planes.map((f,i)=>({...f,id:String(i),eave:9,
    bearing:{East:90,West:270,North:0,South:180}[f.side],
    points:f.points.map(({x,y})=>unproject({x:x*FT,y:y*FT},origin))}));
  const summary=summarize(faces,origin,settings);
  const flat=44*32+14*13+36*8;
  near(summary.flat,flat);
  near(summary.surface,plan.planes.reduce((a,f)=>a+area(f.points)*Math.hypot(1,f.pitch/12),0));
  assert.ok(summary.count>0);
}

const partial=await readRoofNetwork(example({short:true}));
const half=partial.planes[2];
assert.ok(half.edges.includes('Flashing') && half.edges.includes('Ridge'));
const i=half.edges.indexOf('Ridge');
near(Math.abs(half.points[i].y-half.points[(i+1)%half.points.length].y),17);
const extra=await readRoofNetwork(example({extra:true}));
assert.equal(extra.planes.length,5);
assert.ok(extra.notes.some(n=>/without confirmed slope/.test(n)));
for(const cfg of [{omit:true},{conflict:true},{bow:true}])assert.equal(await readRoofNetwork(example(cfg)),null);
const duplicate=example();
duplicate.pages.push({...duplicate.pages[1],number:7});
assert.equal(await readRoofNetwork(duplicate),null);
const ambiguous=example();
ambiguous.vectors.push(...ambiguous.vectors.filter(p=>p.color==='#391bce').map(p=>Object.assign([...p],{color:'#11abef'})));
assert.equal(await readRoofNetwork(ambiguous),null);
const unscaled=example();
unscaled.pages[1].lines.push(line('1/4" = 1\'-0"'));
assert.equal(await readRoofNetwork(unscaled),null);
const open=example();
open.vectors.shift();
assert.equal(await readRoofNetwork(open),null);
console.log('CAD roof network contours, pitch arrows, overlaps and ambiguity checks passed.');
