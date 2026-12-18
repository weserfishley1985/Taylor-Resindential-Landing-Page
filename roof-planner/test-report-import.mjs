import assert from 'node:assert/strict';
import {readReportModel,verifyReportModel} from './dist/report-import.mjs';
import {reportEvidence,lookupPrintedReport,lookupDrawingCopy} from './dist/reviewed-plans.mjs';
import {buildPlanProject} from './dist/plan-building.mjs';
import {createProjectState} from './dist/project.mjs';
import {summarize} from './dist/geometry.mjs';
import {wallPanelLayout} from './dist/wall-panels.mjs';

const base=createProjectState();
const state=buildPlanProject(base,{width:30,depth:18,wallHeight:10,pitch:2,roof:'shed',downslope:'North',name:'Sample',openings:[]},base.origin);
const r=summarize(state.faces,state.origin,state.settings).count,w=wallPanelLayout(state).count;
const line=(text,x=40,y=33)=>({text,x,y});
const cover={width:612,height:792,annotations:[],lines:[
  line('TAYLOR METAL PRODUCTS'),line('PROJECT REPORT',490),line('Sample',40,76),line('January 1, 2026',495,103),
  line('TOTAL PANELS',56,422),line('ROOF & CANOPIES',233,422),line('WALL SIDING',410,422),
  line(String(r+w),56,451),line(String(r),233,451),line(String(w),410,451)
]};
const pages=[cover];
const doc={pages,modelAttachment:async()=>new TextEncoder().encode(JSON.stringify(state))};
assert.equal((await readReportModel(doc)).project.faces.length,1);
assert.equal((await readReportModel({...doc,modelAttachment:async()=>null})).project,undefined);
assert.equal((await readReportModel({...doc,modelAttachment:async()=>'{}'})).project,undefined);
assert.equal(await readReportModel({pages:[{lines:[line('Floor plan')]}]}),null);
const evidence=reportEvidence(pages);
cover.lines[3].text='January 2, 2026';
assert.deepEqual(reportEvidence(pages),evidence);
cover.lines[8].text='900';
assert.notDeepEqual(reportEvidence(pages),evidence);
assert.throws(()=>verifyReportModel(state,pages),/counts/);
assert.equal((await readReportModel(doc)).project,undefined);
assert.equal(await lookupPrintedReport(pages),null);
assert.equal(await lookupDrawingCopy({size:1024},pages,()=>{throw Error('Should not run')}),null);
console.log('Report detection, date handling, invalid attachment and count mismatch passed.');

