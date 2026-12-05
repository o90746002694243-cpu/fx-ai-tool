"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {canStartThreeHourTrade,canStartSixHourTrade}=require("../netlify/functions/weekend-guard");
const {isJstQuietHours}=require("../netlify/functions/quiet-hours");
const {observeGate,summarize}=require("../netlify/functions/notification-kpi");
const at=s=>Date.parse(s);
test("removes only the unnecessary three-hour Friday restriction, including DST",()=>{
 for(const [before,between,tooLate] of [
  ["2026-12-04T15:00:00Z","2026-12-04T17:00:00Z","2026-12-04T21:45:00Z"],
  ["2026-07-10T14:00:00Z","2026-07-10T16:00:00Z","2026-07-10T20:45:00Z"]]){
   assert(canStartSixHourTrade(at(before)));
   assert(!canStartSixHourTrade(at(between)));
   assert(canStartThreeHourTrade(at(between)));
   assert(!canStartThreeHourTrade(at(tooLate)));
 }
 assert(!canStartThreeHourTrade(at("2026-12-05T08:00:00Z")));
 assert(canStartThreeHourTrade(at("2026-12-06T23:30:00Z")));
});
test("quiet-hours and remaining market time are independent guards",()=>{
 assert(isJstQuietHours(at("2026-12-01T17:00:00Z"))); // 02:00
 assert(isJstQuietHours(at("2026-12-01T22:59:59Z"))); // 07:59
 assert(!isJstQuietHours(at("2026-12-01T23:00:00Z"))); // 08:00
 const s=readFileSync(join(__dirname,"../netlify/functions/monitor-market.js"),"utf8");
 assert.match(s,/const shouldNotify = !marketWindowBlocked && !reopeningBlocked && !quietHoursBlocked/);
 assert.match(s,/if \(marketWindowBlocked\) skipReasons.push/);
});
test("logs distinguish an eligible stopped candidate from push failure and do not double-count retries",()=>{
 const t={}, version="v", pair="USD/JPY", start=at("2026-12-04T21:45:00Z");
 observeGate(t,{pair,version,at:start,eligible:true,stage:"market_window"});
 observeGate(t,{pair,version,at:start+1000,eligible:true,stage:"accepted"});
 observeGate(t,{pair:"NZD/JPY",version,at:start,eligible:false,stage:"signal_quality"});
 observeGate(t,{pair,version,at:start+900000,eligible:true,stage:"push_error"});
 const {days,total}=summarize(t,version,start+900000);
 assert.equal(days[0].date,"2026-12-05");
 assert.deepEqual(days[0].gate,{checks:3,eligible:2,stages:{market_window:1,signal_quality:1,push_error:1}});
 assert.equal(total.accepted,0);
});
