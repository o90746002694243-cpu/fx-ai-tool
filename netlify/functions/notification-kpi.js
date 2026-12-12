"use strict";
const HORIZON=3*3600000, RETAIN=90*86400000, MAX=3000, BAR=15*60000;
const PAIRS=["USD/JPY","AUD/JPY","NZD/JPY","CAD/JPY","EUR/JPY"];
const floor=Date.UTC(2000,0,1);
const jst=t=>new Date(t+9*3600000).toISOString().slice(0,10);
const round=n=>Math.round(n*100)/100;
const finite=x=>typeof x==="number"&&Number.isFinite(x);
const available=(a,b)=>a!==null&&b!==null;
function ledger(t){
  if(!t.notificationKpiV1)t.notificationKpiV1={startedAt:null,rows:[]};
  return t.notificationKpiV1;
}
function start(t,now=Date.now()){const k=ledger(t);if(k.startedAt===null)k.startedAt=now;}
function accepted(t,s,now=Date.now()){
  const {key,pair,direction,entryPrice,takeProfit,stopLoss,spreadPips,rr,version,partial,indicatorObservation}=s;
  if(!key||!PAIRS.includes(pair)||!["買い","売り"].includes(direction)||![entryPrice,takeProfit,stopLoss].every(x=>finite(x)&&x>0))return false;
  const buy=direction==="買い";
  if(!(buy?takeProfit>entryPrice&&entryPrice>stopLoss:takeProfit<entryPrice&&entryPrice<stopLoss))return false;
  start(t,now);
  const k=ledger(t);
  k.rows=k.rows.filter(r=>r.at>=now-RETAIN);
  if(k.rows.some(r=>r.key===key))return false;
  k.rows.push({key,pair,direction,entryPrice,takeProfit,stopLoss,spreadPips:finite(spreadPips)&&spreadPips>=0?spreadPips:null,rr:finite(rr)&&rr>0?rr:null,version,partial:!!partial,at:now,end:now+HORIZON,status:"pending",
    ...(indicatorObservation ? {indicatorObservation} : {})});
  k.rows=k.rows.slice(-MAX);
  return true;
}
function thresholds(r,c){
  const hi=c.high,lo=c.low;
  if(!finite(hi)||!finite(lo)||hi<lo)return null;
  return r.direction==="買い"?[hi>=r.takeProfit,lo<=r.stopLoss]:[lo<=r.takeProfit,hi>=r.stopLoss];
}
function judge(r,candles,now){
  // Only finalized M15 observations. A missing or partial interval cannot establish touch order.
  const seen=new Set();
  const bars=candles.filter(c=>finite(c.time)&&finite(c.endTime)&&c.endTime-c.time===BAR&&c.endTime<=now&&c.endTime>r.at&&c.time<r.end).sort((a,b)=>a.time-b.time);
  let cursor=r.at, missing=false,last=null;
  for(const c of bars){
    if(seen.has(c.time))continue;
    seen.add(c.time);
    if(c.time>cursor)missing=true;
    const hit=thresholds(r,c); if(!hit)missing=true;
    cursor=Math.max(cursor,c.endTime);
    if(c.endTime===r.end&&finite(c.close)&&hit)last=c.close;
    if(!hit||!hit.some(Boolean))continue;
    if(missing||c.time<r.at||c.endTime>r.end) return {status:"unverified",mark:null};
    if(hit[0]&&hit[1])return {status:"ambiguous",mark:null};
    return hit[0]?{status:"win",mark:r.takeProfit}:{status:"loss",mark:r.stopLoss};
  }
  if(now<r.end)return null;
  // Wait for the boundary bar to close (at most 15 minutes), not for a price after the deadline.
  if(cursor<r.end&&now<r.end+BAR)return null;
  return {status:!missing&&cursor>=r.end?"timeout":"unverified",mark:!missing&&cursor>=r.end?last:null};
}
// Diagnostic only: keep the official 3-hour verdict and exact-deadline P&L intact.
function timeoutReference(r,candles,now){
  if(!finite(r.spreadPips)||r.spreadPips<0) return {reason:"missing_spread"};
  const at=Math.floor(r.end/BAR)*BAR;
  const lagMs=r.end-at;
  if(!finite(at)||at<=r.at||at>now||lagMs>=BAR) return {reason:"no_recent_final_close"};
  const boundary=candles.filter(c=>c.endTime===at&&c.time===at-BAR);
  if(!boundary.length || boundary.some(c=>!finite(c.close)||c.close<=0||
      !thresholds(r,c)||c.close<c.low||c.close>c.high||c.close!==boundary[0].close)){
    return {reason:"missing_or_inconsistent_final_close"};
  }
  const price=boundary[0].close;
  return {reason:lagMs?"deadline_between_m15_closes":"exact_deadline",price, at,lagMs,
    modelNetPips:round((price-r.entryPrice)*(r.direction==="買い"?1:-1)*100-r.spreadPips)};
}
function settle(t,pair,candles,now=Date.now()){
  for(const r of ledger(t).rows){
    if(r.pair!==pair||r.status!=="pending")continue;
    const result=judge(r,candles,now);
    if(!result)continue;
    r.status=result.status;r.settledAt=now;
    r.netPips=available(result.mark,r.spreadPips)?round((result.mark-r.entryPrice)*(r.direction==="買い"?1:-1)*100-r.spreadPips):null;
    if(r.status==="timeout"&&r.netPips===null)r.timeoutReference=timeoutReference(r,candles,now);
  }
}
function sum(rows,now){
  const out={accepted:rows.length,partial:0,win:0,loss:0,timeout:0,ambiguous:0,unverified:0,pending:0,overdue:0};
  let winSum=0,winN=0,lossSum=0,lossN=0,pips=0,pipsN=0,rrs=0,rrN=0;
  for(const r of rows){
    out[r.status]++;
    if(r.status==="pending"&&now>=r.end+BAR)out.overdue++;
    if(r.partial)out.partial++;
    if(finite(r.rr)){rrs+=r.rr;rrN++;}
    if(finite(r.netPips)){
      pips+=r.netPips;pipsN++;
      if(r.status==="win"&&r.netPips>0){winSum+=r.netPips;winN++;}
      if(r.status==="loss"&&r.netPips<0){lossSum-=r.netPips;lossN++;}
    }
  }
  out.judged=out.accepted-out.pending;
  return {...out,winRatePct:out.judged?round(100*out.win/out.judged):null,
    sampleReady:out.judged>=30, plannedRR:rrN?round(rrs/rrN):null,
    realizedModelRR:winN&&lossN?round((winSum/winN)/(lossSum/lossN)):null,
    pipsSample:pipsN, meanModelNetPips:pipsN?round(pips/pipsN):null,
    expectancyComplete:out.judged>0&&pipsN===out.judged};
}
const STAGES=["accepted","push_error","push_config","not_attempted","market_window","quiet_hours","reopen_wait","stale","important_event","pending","cooldown","signal_quality"];
function observeGate(t, {pair,version,at,eligible,stage}){
  if(!PAIRS.includes(pair)||!STAGES.includes(stage)||!finite(at)||!version)return;
  start(t,at);
  const k=ledger(t), day=jst(at), cutoff=jst(at-14*86400000);
  const days=k.gates??={};
  for(const d of Object.keys(days)) if(d<cutoff)delete days[d];
  const newDay=days[day]??={};
  if(newDay.version!==version){newDay.version=version;newDay.pairs={};}
  const p=newDay.pairs[pair]??={lastSlot:-1, checks:0, eligible:0, stages:{}};
  const slot=Math.floor(at/BAR);
  if(slot<=p.lastSlot)return; // one observation per fifteen-minute pair slot
  p.lastSlot=slot; p.checks++; if(eligible)p.eligible++;
  p.stages[stage]=(p.stages[stage]||0)+1;
}
function gateTotals(day,version){
  if(day?.version!==version)return {checks:0,eligible:0,stages:{}};
  const o={checks:0,eligible:0,stages:{}};
  for(const p of Object.values(day.pairs)){
    o.checks+=p.checks;o.eligible+=p.eligible;
    for(const [s,n] of Object.entries(p.stages))o.stages[s]=(o.stages[s]||0)+n;
  }return o;
}
function summarize(t,version,now=Date.now()){
  const k=t.notificationKpiV1;if(!k||!finite(k.startedAt)||k.startedAt<floor)return {state:"not_started",days:[],total:null};
  const earliest=Math.max(k.startedAt,now-RETAIN);
  const rows=k.rows.filter(r=>r.version===version&&r.at>=earliest&&r.at<=now);
  const byDay={}; for(const r of rows)(byDay[jst(r.at)]??=[]).push(r);
  const dates=[]; const endDay=jst(now);
  for(let d=Math.max(Date.parse(jst(earliest)),Date.parse(endDay)-13*86400000);d<=Date.parse(endDay);d+=86400000){
    const date=new Date(d).toISOString().slice(0,10);
    const day=sum(byDay[date]??[],now);
    dates.unshift({date,isPartial:date===endDay||date===jst(earliest),...day,volumeInRange:day.accepted>=5&&day.accepted<=10,gate:gateTotals(k.gates?.[date],version)});
  }
  return {state:"collecting",trackingStartedAt:new Date(k.startedAt).toISOString(),scope:"OneSignal accepted; not device delivery or executed trades",
    days:dates,total:sum(rows,now),pairs:PAIRS.map(pair=>({pair,...sum(rows.filter(r=>r.pair===pair),now)}))};
}
module.exports={start,accepted,settle,summarize,judge,observeGate,HORIZON,PAIRS};
