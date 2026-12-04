"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {readFileSync}=require("node:fs"),{join}=require("node:path"),vm=require("node:vm");
const src=readFileSync(join(__dirname,"../fx-goals.html"),"utf8").split("<script>")[1].split("</script>")[0];
const {accepted,settle,summarize}=require("../netlify/functions/notification-kpi");
async function render(response){
  const nodes=new Map(), requests=[];
  function el(id){if(!nodes.has(id))nodes.set(id,{hidden:false,disabled:false,textContent:"",rows:[],querySelector(){return this;},
    replaceChildren(){this.rows=[];},insertRow(){const a=[];this.rows.push(a);return {insertCell(){const c={};a.push(c);return c;}}},
    addEventListener(){}});return nodes.get(id);}
  const c={document:{getElementById:el},fetch:async(url,options)=>(requests.push({url,options}),response)};
  await vm.runInNewContext(src.replace(/;load\(\);\s*$/,";load();"),c);
  return {el,requests};
}
test("page renders real aggregate shape and only calls read-only status",async()=>{
  const at=Date.parse("2026-12-01T09:00:00Z"), tracker={}, v="test";
  accepted(tracker,{key:"private-identifier",pair:"USD/JPY",direction:"買い",entryPrice:100,takeProfit:100.2,stopLoss:99.9,spreadPips:0.5,rr:1.8,version:v},at);
  settle(tracker,"USD/JPY",[{time:at,endTime:at+900000,high:100.21,low:100,close:100.2}],at+900000);
  const {el,requests}=await render({ok:true,json:async()=>({ok:true,monitoringHealth:[],notificationKpi:summarize(tracker,v,at+900000)})});
  assert.equal(requests.length,1);assert.equal(requests[0].url,"/.netlify/functions/market-status");
  assert.equal(el("report").hidden,false);assert.match(el("totals").textContent,/送信受理 1件.*利確率 100%/);
  assert.equal(el("pairs").rows.length,5);assert.doesNotMatch(el("totals").textContent,/private-identifier/);
});
test("page separates missing history from failed retrieval without inventing zero",async()=>{
  let o=await render({ok:false});assert.equal(o.el("report").hidden,true);assert.match(o.el("status").textContent,/取得できません/);
  o=await render({ok:true,json:async()=>({ok:true,notificationKpi:{state:"not_started"}})});
  assert.match(o.el("status").textContent,/集計開始前/);
});
