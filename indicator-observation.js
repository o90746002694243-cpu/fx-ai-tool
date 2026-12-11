"use strict";
const {isFxMarketOpen}=require("./fx-market-hours");
const BAR = 15 * 60 * 1000;
const LIMIT = 120;
const finite = Number.isFinite;
const mean = a => a.reduce((x,y)=>x+y,0)/a.length;
function ema(values, n) {
  let last = mean(values.slice(0,n));
  const out = [last], alpha = 2/(n+1);
  for (const v of values.slice(n)) {
    last += alpha*(v-last);
    out.push(last);
  }
  return out;
}

// Captured at decision time, independent of score, eligibility, push and settlement.
function observeIndicators(candles, asOf) {
  const base = {schema:1, interval:"15min", candleEnd:null, macd:null, stochastic:null};
  if (!Array.isArray(candles) || !finite(asOf)) return {...base,reason:"invalid_input"};
  const bars = candles.filter(c=>c && finite(c.time) && c.time % BAR === 0 &&
    c.endTime === c.time+BAR && c.endTime<=asOf).slice(-LIMIT);
  base.candleEnd = bars.at(-1)?.endTime ?? null;
  if (bars.length < LIMIT) return {...base,reason:"insufficient_history"};
  if (asOf-base.candleEnd >= BAR) return {...base,reason:"stale"};
  // Expected weekend closure is not a missing quote. No synthetic candles are added.
  for (let i=1;i<bars.length;i++) {
    const prior=bars[i-1], next=bars[i];
    if (next.time===prior.endTime) continue;
    if (next.time<prior.endTime || next.time-prior.endTime>3*86400000)
      return {...base,reason:"noncontiguous_history"};
    for (let t=prior.endTime;t<next.time;t+=BAR)
      if (isFxMarketOpen(new Date(t))) return {...base,reason:"noncontiguous_history"};
  }
  if (bars.some(c=>![c.close,c.high,c.low].every(x=>finite(x)&&x>0) ||
      c.low>c.close || c.high<c.close))
    return {...base,reason:"invalid_price"};
  const closes = bars.map(c=>c.close);
  const slow = ema(closes,26);
  const fast = ema(closes,12).slice(26-12);
  const line = slow.map((v,i)=>fast[i]-v);
  const signal = ema(line,9).at(-1);
  const macd = {line:line.at(-1),signal,histogram:line.at(-1)-signal};
  const raw = [];
  for (let i=bars.length-5;i<bars.length;i++) {
    const window = bars.slice(i-13,i+1);
    const high = Math.max(...window.map(c=>c.high));
    const low = Math.min(...window.map(c=>c.low));
    if (high===low) return {...base,macd,reason:"flat_stochastic_range"};
    raw.push(100*(bars[i].close-low)/(high-low));
  }
  const smooth = [0,1,2].map(i=>mean(raw.slice(i,i+3)));
  return {...base,macd,stochastic:{k:smooth.at(-1),d:mean(smooth)},reason:null};
}
module.exports={observeIndicators};
