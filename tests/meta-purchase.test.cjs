const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const crypto = require('node:crypto');

function harness(send) {
  const rows=new Map(); let calls=0; let sentEvent;
  const db={metaPurchaseDelivery:{
    findUnique: async ({where})=>rows.get(where.orderId)||null,
    upsert: async ({where,create})=> {if(!rows.has(where.orderId)) rows.set(where.orderId,{...create,claimToken:null,claimedAt:null,sentAt:null}); return rows.get(where.orderId)},
    updateMany: async ({where,data})=> {const row=rows.get(where.orderId); if(!row || row.sentAt || ('claimToken' in where && row.claimToken!==where.claimToken) || (where.OR && row.claimedAt && row.claimedAt>=where.OR[1].claimedAt.lt)) return {count:0}; Object.assign(row,data); return {count:1}},
  },order:{findUnique:async()=>({code:'ORD-1034',name:'Jane Doe',phone:'01712345678',email:'a@example.test',ip:'192.0.2.1',total:2150,attribution:JSON.stringify({fbp:'fb.1.123.45',fbc:'fb.1.123.foo'}),items:[{productId:2,qty:2,price:1000},{productId:5,qty:1,price:150}]})}};
  const capi=async evt=> {calls++;sentEvent=evt;return send(evt)};
  const load=loader({'./db':{db},'./capi':{sendCapi:capi}});
  return {invoke:load('lib/meta-purchase.ts').sendOrderPurchase,rows,calls:()=>calls,event:()=>sentEvent};
}

test('concurrent duplicate calls send once, stable order ID and checkout attribution', async () => {
  let finish; const wait=new Promise(r=>finish=r);
  const h=harness(async()=>{await wait;return {ok:true,configured:true}});
  const first=h.invoke(34,{userAgent:'test browser'}); await new Promise(r=>setImmediate(r));
  const duplicate=await h.invoke(34); assert.equal(duplicate.skipped,true); finish();
  assert.equal((await first).ok,true); assert.equal((await h.invoke(34)).skipped,true); assert.equal(h.calls(),1);
  const e=h.event(); assert.equal(e.eventName,'Purchase');assert.equal(e.eventId,'ORD-1034');assert.equal(e.apiVersion,'v26.0');
  assert.equal(e.customData.order_id,e.eventId);assert.equal(e.customData.value,2150); assert.equal(e.customData.currency,'BDT');assert.equal(e.customData.num_items,3);
  assert.equal(JSON.stringify(e.customData.contents),JSON.stringify([{id:'2',quantity:2,item_price:1000},{id:'5',quantity:1,item_price:150}]));
  assert.equal(e.userData.fbp,'fb.1.123.45');assert.equal(e.userData.fbc,'fb.1.123.foo');assert.equal(e.userData.userAgent,'test browser');assert.ok(h.rows.get(34).sentAt);
});

test('failed, unconfigured and expired-claim sends remain retryable; legacy orders are not resent', async () => {
  let attempt=0;const h=harness(async()=>({ok:++attempt===2,configured:true}));
  assert.equal((await h.invoke(1,{existingOnly:true})).skipped,true); assert.equal(h.calls(),0);
  assert.equal((await h.invoke(1)).ok,false); assert.equal(h.rows.get(1).sentAt,null);assert.equal(h.rows.get(1).claimToken,null);
  assert.equal((await h.invoke(1,{existingOnly:true})).ok,true); assert.equal(h.calls(),2);
  const expired=harness(async()=>({ok:true,configured:true}));
  expired.rows.set(2,{orderId:2,claimToken:'old',claimedAt:new Date(Date.now()-180000),sentAt:null});
  assert.equal((await expired.invoke(2,{existingOnly:true})).ok,true);
});

test('CAPI v26 payload includes hashed matching data and requires explicit receipt; secrets are redacted', async () => {
  const logs=[]; let request;
  const db={trackingEvent:{create:async data=>logs.push(data)}};
  const secret='sample-secret-123';
  const load=loader({'./db':{db},'./settings':{getSettings:async()=>({}),envFallback:()=>({integrations:{metaPixelId:'123456',metaAccessToken:secret}})},'./outbound-budget':{acquireOutbound:()=>()=>{}}});
  const {sendCapi}=load('lib/capi.ts'); const old=global.fetch;
  try {
    global.fetch=async (url,opts)=>{request={url,body:JSON.parse(opts.body)};return {ok:true,json:async()=>({events_received:1})}};
    const result=await sendCapi({eventName:'Purchase',eventId:'ORD-1034',apiVersion:'v26.0',requireReceipt:true,userData:{phone:'01712345678',email:' User@Example.Test ',fbp:'fb.1.1.2',fbc:'fb.1.3.4'},customData:{order_id:'ORD-1034',value:2150,currency:'BDT'}});
    assert.equal(result.ok,true);assert.match(request.url,/graph\.facebook\.com\/v26\.0\/123456\/events/);
    const event=request.body.data[0];assert.equal(event.event_id,'ORD-1034');assert.equal(event.action_source,'website');assert.ok(Math.abs(event.event_time-Math.floor(Date.now()/1000))<5);
    assert.equal(event.user_data.em[0],crypto.createHash('sha256').update('user@example.test').digest('hex')); assert.equal(event.user_data.fbp,'fb.1.1.2');assert.equal(event.user_data.fbc,'fb.1.3.4');
    global.fetch=async()=>({ok:true,json:async()=>({events_received:0,error:{message:`bad ${secret}`}})});
    const fail=await sendCapi({eventName:'Purchase',eventId:'ORD-1034',apiVersion:'v26.0',requireReceipt:true});
    assert.equal(fail.ok,false);assert.ok(!JSON.stringify(logs).includes(secret));assert.ok(!JSON.stringify(fail).includes(secret));
  } finally {global.fetch=old}
});

test('a concurrent insert unique conflict is safely followed by an atomic claim', async () => {
  const row={orderId:11,claimToken:null,claimedAt:null,sentAt:null}; let calls=0;
  const db={metaPurchaseDelivery:{upsert:async()=>{throw Object.assign(new Error('unique conflict'),{code:'P2002'})},updateMany:async({where,data})=>{
    if (where.claimToken && where.claimToken !== row.claimToken) return {count:0};
    if (where.sentAt===null && row.sentAt) return {count:0}; Object.assign(row,data);return {count:1};
  }},order:{findUnique:async()=>({code:'ORD-11',name:'Demo',phone:'01710000000',email:null,ip:null,total:100,attribution:'{}',items:[]})}};
  const f=loader({'./db':{db},'./capi':{sendCapi:async()=>{calls++;return {ok:true,configured:true}}}})('lib/meta-purchase.ts').sendOrderPurchase;
  assert.equal((await f(11)).ok,true); assert.equal(calls,1); assert.ok(row.sentAt);
});


test('purchase source URL strips sensitive query and credentials', () => {
  const {safePurchaseSourceUrl} = loader({'./db':{db:{}},'./capi':{sendCapi:()=>{}}})('lib/meta-purchase.ts');
  assert.equal(safePurchaseSourceUrl('https://user:pass@shop.example/checkout?recoveryToken=secret#part'), 'https://shop.example/checkout');
  assert.equal(safePurchaseSourceUrl('javascript:alert(1)'), undefined);
  assert.equal(safePurchaseSourceUrl('not-a-url'), undefined);
});
