"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {observeIndicators}=require("../netlify/functions/indicator-observation");
const kpi=require("../netlify/functions/notification-kpi");
const STEP=900000;
const start=Date.UTC(2026,11,7);
function linear(n=120, dir=1) {
  return Array.from({length:n},(_,i)=>{
    const close=150+i*dir,time=start+i*STEP;
    return {time,endTime:time+STEP,close,high:close+1,low:close-1};
  });
}
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);
test("MACD 12/26/9 and full stochastic 14/3/3 match hand-calculated linear series",()=>{
  for (const dir of [1,-1]) {
    const b=linear(120,dir);
    const o=observeIndicators(b,b.at(-1).endTime);
    assert.equal(o.reason,null);
    near(o.macd.line,dir*7);
    near(o.macd.signal,dir*7);
    near(o.macd.histogram,0);
    near(o.stochastic.k,dir===1?100*14/15:100/15);
    near(o.stochastic.d,o.stochastic.k);
  }
});
test("unfinished or later bars cannot influence a recorded snapshot",()=>{
  const b=linear(121), cut=b[119].endTime+20000;
  b[120].high=999;
  assert.deepEqual(observeIndicators(b,cut),observeIndicators(b.slice(0,120),cut));
});
test("unknown is preserved for insufficient, stale and missing live data",()=>{
  const b=linear(121),end=b.at(-1).endTime;
  assert.equal(observeIndicators(b.slice(0,119),end).reason,"insufficient_history");
  assert.equal(observeIndicators(b,end+STEP).reason,"stale");
  b.splice(60,1);
  assert.equal(observeIndicators(b,end).reason,"noncontiguous_history");
});
test("a true market closure is not fabricated as synthetic price history",()=>{
  const friClose=Date.UTC(2026,11,11,22);
  const sunOpen=Date.UTC(2026,11,13,22);
  const b=linear().map((c,i)=>{
    const time=i<105?friClose-(105-i)*STEP:sunOpen+(i-105)*STEP;
    return {...c,time,endTime:time+STEP};
  });
  assert.equal(observeIndicators(b,b.at(-1).endTime).reason,null);
});
test("flat range leaves stochastic unavailable but still records MACD",()=>{
  const b=linear().map(x=>({...x,close:150,high:150,low:150}));
  const o=observeIndicators(b,b.at(-1).endTime);
  assert.equal(o.reason,"flat_stochastic_range");
  assert.equal(o.stochastic,null);
  assert.equal(o.macd.histogram,0);
});
test("new metadata sticks to the accepted ID without changing deduplication, settlement or dashboard summaries",()=>{
  const b=linear(), now=b.at(-1).endTime + 25*1000;
  const indicatorObservation=observeIndicators(b,now);
  const data={key:"id-1",pair:"USD/JPY",direction:"買い",entryPrice:161,takeProfit:161.15,stopLoss:160.9,spreadPips:0.3,rr:1.5,version:"v"};
  const former={},next={};
  assert.equal(kpi.accepted(former,data,now),true);
  assert.equal(kpi.accepted(next,{...data,indicatorObservation},now),true);
  assert.equal(kpi.accepted(next,{...data,indicatorObservation:null},now+1000),false);
  const hit={time:b.at(-1).endTime+STEP,endTime:b.at(-1).endTime+STEP*2,high:161.2,low:161.0,close:161.15};
  const first={time:b.at(-1).endTime,endTime:b.at(-1).endTime+STEP,high:161.05,low:160.98,close:161};
  for(const tracker of [former,next]) kpi.settle(tracker,data.pair,[first,hit],hit.endTime);
  const {indicatorObservation:stored,...rest}=JSON.parse(JSON.stringify(next)).notificationKpiV1.rows[0];
  assert.deepEqual(stored,indicatorObservation);
  assert.deepEqual(rest, former.notificationKpiV1.rows[0]);
  assert.equal(rest.status,"win");
  assert.deepEqual(kpi.summarize(former,"v",hit.endTime),kpi.summarize(next,"v",hit.endTime));
});
test("live monitors calculate these only after push acceptance; production and local mirrors match",()=>{
  const rd=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
  for(const f of ["monitor-market.js","notification-kpi.js","indicator-observation.js"])
    assert.equal(rd(f),rd("netlify/functions/"+f));
  const s=rd("monitor-market.js");
  assert.ok(s.indexOf("const shouldNotify =") < s.indexOf("if (!pushResult.accepted)"));
  assert.ok(s.indexOf("if (!pushResult.accepted)") < s.indexOf("indicatorObservation = observeIndicators("));
  assert.ok(s.indexOf("indicatorObservation = observeIndicators(") < s.indexOf("kpi.accepted(tracker,"));
});
