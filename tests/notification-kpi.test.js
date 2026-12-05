"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const {start,accepted,settle,summarize,HORIZON,judge}=require("../netlify/functions/notification-kpi");
const t=Date.parse("2026-11-30T00:00:00Z"), m=900000;
const record={key:"fake-identifier",pair:"USD/JPY",direction:"買い",entryPrice:150,takeProfit:150.15,stopLoss:149.91,spreadPips:.6,rr:1.5,version:"current"};
const bar=(i,h=150.04,l=149.98,close=150)=>({time:t+i*m,endTime:t+(i+1)*m,high:h,low:l,close});
const all=()=>Array.from({length:12},(_,i)=>bar(i));
const newTracker=()=>{const x={};accepted(x,record,t);return x;};
test("starts prospectively and never fabricates past alerts",()=>{
  const x={strategyStats:{current:{"USD/JPY":{wins:100}}}};
  assert.equal(summarize(x,"current",t).state,"not_started");
  start(x,t);
  const actual=summarize(x,"current",t);
  assert.equal(actual.total.accepted,0); assert.equal(actual.total.winRatePct,null);
});
test("accepted only, version-filtered, deduplicated, no raw identifiers exposed",()=>{
  const x=newTracker();
  assert.equal(accepted(x,record,t+1),false);
  assert.equal(accepted(x,{...record,key:"fake-partial",partial:true},t+1),true);
  assert.equal(accepted(x,{...record,key:"fake-old",version:"other"},t+2),true);
  const s=summarize(x,"current",t+m);
  assert.equal(s.total.accepted,2); assert.equal(s.total.partial,1);
  assert.equal(s.total.pending,2); assert.equal(s.total.winRatePct,null);
  assert.doesNotMatch(JSON.stringify(s),/fake-|entryPrice|stopLoss/);
});
test("first touch wins or loses, same-bar ties are not wins",()=>{
  let x=newTracker(); settle(x,record.pair,[bar(0,150.2),bar(1,150,149.8)],t+2*m); assert.equal(summarize(x,"current",t+2*m).total.win,1);
  x=newTracker(); settle(x,record.pair,[bar(0,150,149.8),bar(1,150.2)],t+2*m); assert.equal(summarize(x,"current",t+2*m).total.loss,1);
  x=newTracker(); settle(x,record.pair,[bar(0,150.2,149.8)],t+m); assert.equal(summarize(x,"current",t+m).total.ambiguous,1);
});
test("deadline, pending, missing price, late touches and gaps",()=>{
  const x=newTracker(); const endpoint=t+HORIZON;
  settle(x,record.pair,[bar(0,150.2)],t+m-1);assert.equal(x.notificationKpiV1.rows[0].status,"pending");
  settle(x,record.pair,[...all(),bar(12,150.3)],endpoint+m); assert.equal(x.notificationKpiV1.rows[0].status,"timeout");
  assert.equal(summarize(x,"current",endpoint+m).total.winRatePct,0);
  assert.equal(summarize(x,"current",endpoint+m).total.meanModelNetPips,-.6);
  const gap=newTracker();settle(gap,record.pair,[bar(1,150.2)],t+2*m);assert.equal(gap.notificationKpiV1.rows[0].status,"unverified");
  const mid={...record,at:t+1,end:t+1+HORIZON};assert.equal(judge(mid,[bar(0,150.2)],t+m).status,"unverified");
});
test("RR, 60% denominator and dates are JST with incomplete days marked",()=>{
  const x=newTracker(), k=x.notificationKpiV1;
  k.rows[0]={...k.rows[0],status:"win",netPips:14.4};
  for(const [i,status,netPips] of [[1,"loss",-9.6],[2,"timeout",null],[3,"ambiguous",null],[4,"unverified",null]]){
    const at=t+i*m;
    k.rows.push({...k.rows[0],key:"k"+i,at,end:at+HORIZON,status,netPips});
  }
  const a=summarize(x,"current",t+26*3600000);
  assert.equal(a.total.winRatePct,20);assert.equal(a.total.sampleReady,false);
  assert.equal(a.total.realizedModelRR,1.5);assert.equal(a.total.expectancyComplete,false);
  assert.equal(a.days.find(d=>d.accepted===5).volumeInRange,true);
  assert.equal(a.days.find(d=>d.accepted===5).isPartial,true);
  const b={};accepted(b,record,Date.parse('2026-12-01T15:00:00Z'));assert.equal(summarize(b,"current",Date.parse('2026-12-01T15:00:00Z')).days[0].date,'2026-12-02');
});
