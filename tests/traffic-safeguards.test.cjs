const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const fs = require('node:fs');

test('outbound budgets cap rate and concurrency per provider and release slots safely', () => {
  const load = loader();
  const {acquireOutbound} = load('lib/outbound-budget.ts');
  const held = Array.from({length:12}, () => acquireOutbound('meta'));
  assert.ok(held.every(Boolean)); assert.equal(acquireOutbound('meta'), null);
  held[0](); held[0]();
  const next = acquireOutbound('meta'); assert.ok(next);
  held.slice(1).forEach(release => release()); next();
  const bucket = load.runtime.__outboundBudget.get('meta');
  const before = bucket.hits.length;
  for (let i=before; i<600; i++) { const release = acquireOutbound('meta'); assert.ok(release); release(); }
  assert.equal(acquireOutbound('meta'), null);
  assert.ok(acquireOutbound('tiktok'), 'providers are isolated from each other');
  bucket.hits = bucket.hits.map(() => Date.now()-60_001);
  assert.ok(acquireOutbound('meta'), 'budget recovers after the time window');
});

test('legitimate browser push service URLs are accepted, arbitrary destinations are rejected', () => {
  const {safePushEndpoint} = loader()('lib/push-endpoint.ts');
  for (const endpoint of ['https://fcm.googleapis.com/fcm/send/test','https://updates.push.services.mozilla.com/wpush/v2/test','https://web.push.apple.com/Q/test','https://db5.notify.windows.com/w/?token=x']) assert.equal(safePushEndpoint(endpoint), true, endpoint);
  for (const endpoint of ['http://fcm.googleapis.com/a','https://fcm.googleapis.com.evil.invalid/a','https://127.0.0.1/a','https://fcm.googleapis.com@evil.invalid/a','https://fcm.googleapis.com:444/a','https://fcm.googleapis.com/','https://web.push.apple.com.evil.invalid/a','https://db5.notify.windows.com.evil.invalid/a']) assert.equal(safePushEndpoint(endpoint), false, endpoint);
});

test('push sending skips bad stored endpoints, bounds concurrency and reports unsent throttled items', async () => {
  let active=0, peak=0, sent=0;
  const wp = {setVapidDetails(){}, sendNotification:async () => { active++;peak=Math.max(active,peak);await new Promise(r=>setImmediate(r));active--;sent++; }};
  const db = {setting:{findMany:async()=>[{key:'push_vapid_public',value:'p'},{key:'push_vapid_private',value:'q'}],findUnique:async()=>null},pushSubscription:{deleteMany:async()=>{}}};
  const api = loader({'web-push':wp, './db':{db}, './db-ensure':{ensureExtraTables:async()=>{}}})('lib/webpush.ts');
  const subs = Array.from({length:310}, (_,i) => ({id:i,endpoint:'https://fcm.googleapis.com/fcm/send/'+i,p256dh:'p',auth:'a'}));
  subs.push({id:999,endpoint:'https://127.0.0.1/private',p256dh:'p',auth:'a'});
  const result = await api.sendPushToSubs(subs,{title:'hello'});
  assert.equal(sent,300); assert.equal(result.sent,300); assert.equal(result.throttled,10); assert.equal(result.failed,11); assert.ok(peak<=8);
});

test('image variant route rejects invalid suffix before the database; old and current URLs still work', async () => {
  let calls=0;
  const db={media:{findUnique:async ({select}) => {calls++; return select.variantsJson ? {variantsJson:'{}'} : {data:Buffer.from('img'),size:3,mime:'image/webp'};}, create:async()=>({id:'variant',size:3}),update:async()=>{}}};
  const mocks={'next/server':{NextResponse:{}}, '@/lib/db':{db}, '@/lib/image-variants':{renderVariant:async()=>Buffer.from('img'),isVariantWidth:w=>[200,300,400,600,800,1000,1200].includes(w)}};
  const api=loader(mocks)('app/api/media/[id]/[variant]/route.ts');
  const get=variant=>api.GET(new Request('http://localhost'),{params:Promise.resolve({id:'id',variant})});
  for(const v of ['garbage','w999999','w300v999','w0300v2','w300v0']) assert.equal((await get(v)).status,404,v);
  assert.equal(calls,0); assert.equal((await get('w1200')).status,200); assert.equal((await get('w80')).status,200); assert.equal((await get('w160')).status,200); assert.equal((await get('w300v1')).status,200); assert.equal((await get('w300v2')).status,200);
});

test('rate caps protect public search and outbound-triggering routes while preserving checkout headroom', () => {
  const read=p=>fs.readFileSync(p,'utf8');
  assert.match(read('app/api/track/event/route.ts'), /rateLimit\("event:" \+ ip, 300,/);
  assert.match(read('app/api/track/courier/route.ts'), /rateLimit\("track:" \+ ip, 30,/);
  assert.match(read('app/api/search/route.ts'), /rateLimit\("search:" \+ getClientIp\(req\), 160,/);
  assert.match(read('app/api/checkout/route.ts'), /rateLimit\("checkout:" \+ ip, 120,/);
  assert.match(read('lib/capi.ts'), /acquireOutbound\("meta"\)/);
  assert.match(read('lib/tiktok.ts'), /acquireOutbound\("tiktok"\)/);
  assert.match(read('lib/steadfast.ts'), /acquireOutbound\("steadfast-status"\)/);
});

test('event requests above the per-IP limit are throttled without making more outbound calls', async () => {
  const counters = new Map(); let meta=0, tiktok=0;
  const mocks={
    'next/server':{NextResponse:{json:(body,opts={})=>({body,status:opts.status || 200})}},
    '@/lib/db':{db:{trackingEvent:{create:async()=>{}}}},
    '@/lib/settings':{getSettings:async()=>({}),envFallback:()=>({integrations:{metaPixelId:'p',metaAccessToken:'t'}})},
    '@/lib/capi':{sendCapi:async()=>{meta++;return {ok:true,configured:true}}},
    '@/lib/tiktok':{sendTikTokEvent:async()=>{tiktok++;return {ok:true,configured:true}}},
    '@/lib/ua':{getClientIp:()=> '198.51.100.1'},
    '@/lib/auth':{rateLimit:(key,max)=>{const count=counters.get(key)||0;if(count>=max)return false;counters.set(key,count+1);return true}},
  };
  const api=loader(mocks)('app/api/track/event/route.ts');
  const send=()=>api.POST(new Request('http://localhost',{method:'POST',body:JSON.stringify({name:'ViewContent'})}));
  for(let i=0;i<300;i++) assert.equal((await send()).body.ok,true);
  const limited=await send(); assert.equal(limited.body.throttled,true); assert.equal(meta,300); assert.equal(tiktok,300);
});

test('push registration rejects arbitrary endpoint before writing and permits a browser endpoint', async () => {
  let writes=0;
  const mocks={
    'next/server':{NextResponse:{json:(body,opts={})=>({body,status:opts.status||200})}},
    '@/lib/db':{db:{pushSubscription:{upsert:async()=>{writes++}}}},
    '@/lib/db-ensure':{ensureExtraTables:async()=>{}}, '@/lib/webpush':{getVapid:async()=>({publicKey:'p'})},
    '@/lib/customer-auth':{getCustomerSessionFromRequest:async()=>null},
    '@/lib/phone':{normalizeBDPhone:p=>p}, '@/lib/auth':{rateLimit:()=>true}, '@/lib/ua':{getClientIp:()=> 'test'},
  };
  const api=loader(mocks)('app/api/push/route.ts');
  const send=endpoint=>api.POST(new Request('http://localhost',{method:'POST',body:JSON.stringify({subscription:{endpoint,keys:{p256dh:'p',auth:'a'}}})}));
  assert.equal((await send('https://127.0.0.1/private')).status,400);assert.equal(writes,0);
  assert.equal((await send('https://fcm.googleapis.com/fcm/send/example')).status,200);assert.equal(writes,1);
});

test('tracking provider sender returns a failure without calling network when its budget is exhausted', async () => {
  const mocks={'./settings':{getSettings:async()=>({}),envFallback:()=>({integrations:{metaPixelId:'p',metaAccessToken:'t',tiktokPixelId:'p',tiktokAccessToken:'t'}})}, './db':{db:{trackingEvent:{create:async()=>{}}}}};
  const load=loader(mocks); const {acquireOutbound}=load('lib/outbound-budget.ts');
  for (const service of ['meta','tiktok']) for(let i=0;i<600;i++){const release=acquireOutbound(service); assert.ok(release); release();}
  let requests=0;const before=global.fetch;
  try {
    global.fetch=async()=>{requests++;throw Error('must not call')};
    const meta=await load('lib/capi.ts').sendCapi({eventName:'Purchase',eventId:'event'});
    const tt=await load('lib/tiktok.ts').sendTikTokEvent({event:'Purchase',eventId:'event'});
    assert.equal(meta.ok,false); assert.equal(tt.ok,false); assert.match(meta.error,/rate limited/); assert.match(tt.error,/rate limited/); assert.equal(requests,0);
  } finally {global.fetch=before}
});
