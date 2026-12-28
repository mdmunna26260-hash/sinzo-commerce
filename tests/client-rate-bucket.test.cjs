const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loader} = require('./load-ts.cjs');

test('one bucket per IP, burst capacity, refill and recovery', () => {
  const load=loader(); const {consumeClientTraffic:hit}=load('lib/client-rate-bucket.ts');
  const now=1_000_000;
  for(let i=0;i<360;i++) assert.equal(hit('198.51.100.1',now).allowed,true);
  assert.equal(hit('198.51.100.1',now).allowed,false);
  assert.equal(hit('198.51.100.1',now).retryAfter,1);
  assert.equal(hit('198.51.100.2',now).allowed,true);
  for(let i=0;i<6;i++) assert.equal(hit('198.51.100.1',now+1000).allowed,true);
  assert.equal(hit('198.51.100.1',now+1000).allowed,false);
  for(let i=0;i<360;i++) assert.equal(hit('198.51.100.1',now+61_000).allowed,true);
  assert.equal(hit('198.51.100.1',now+61_000).allowed,false);
  assert.equal(hit('0.0.0.0',now).allowed,true);
  assert.equal(load.runtime.__clientTrafficBucket.clients.has('0.0.0.0'),false);
});

test('client bucket memory is bounded and oldest entries are evicted', () => {
  const load=loader(); const {consumeClientTraffic:hit}=load('lib/client-rate-bucket.ts');
  for(let i=0;i<20_001;i++) hit('test-'+i,1000);
  const buckets=load.runtime.__clientTrafficBucket.clients;
  assert.equal(buckets.size,20_000); assert.equal(buckets.has('test-0'),false); assert.equal(buckets.has('test-20000'),true);
});

test('search, event and courier consume the same budget; other clients and checkout are unaffected', async () => {
  let ip='198.51.100.1', searchCount=0, eventCount=0;
  const next={NextResponse:{json:(body,opts={})=>({body,status:opts.status||200,headers:opts.headers||{}})}};
  const mocks={
    'next/server':next, '@/lib/ua':{getClientIp:()=>ip}, '@/lib/auth':{rateLimit:()=>true},
    '@/lib/db':{db:{product:{findMany:async()=>{searchCount++;return []}},trackingEvent:{create:async()=>{eventCount++}}}},
    '@/lib/search':{terms:()=>[],productSearchWhere:()=>null},
    '@/lib/settings':{getSettings:async()=>({}),envFallback:()=>({integrations:{}})},
    '@/lib/capi':{sendCapi:async()=>({ok:true,configured:false})}, '@/lib/tiktok':{sendTikTokEvent:async()=>({ok:true,configured:false})},
    '@/lib/steadfast':{}, '@/lib/courier-booking':{}, '@/lib/courier-tracking':{liveForOrder:async()=>({snapshot:null,cached:false,checkedAt:'',configured:true})},
    '@/lib/slug':{}, '@/lib/phone':{normalizeBDPhone:()=>''},
  };
  const load=loader(mocks), search=load('app/api/search/route.ts'), event=load('app/api/track/event/route.ts'), courier=load('app/api/track/courier/route.ts');
  const query=()=>new Request('http://example.test/api/search');
  const post=()=>new Request('http://example.test/api/track/event',{method:'POST',body:JSON.stringify({name:'ViewContent'})});
  for(let i=0;i<180;i++) assert.equal((await search.GET(query())).status,200);
  for(let i=0;i<180;i++) assert.equal((await event.POST(post())).status,200);
  const state=load.runtime.__clientTrafficBucket; const entry=state.clients.get(ip); entry.tokens=0;entry.updatedAt=Date.now()+60_000;
  const blocked=await courier.GET(new Request('http://example.test/api/track/courier?q=x'));
  assert.equal(blocked.status,429); assert.ok(+blocked.headers['Retry-After']>=1);
  assert.equal((await search.GET(query())).status,429); assert.equal((await event.POST(post())).body.throttled,true);
  assert.equal(searchCount,180); assert.equal(eventCount,180);
  ip='198.51.100.2'; assert.equal((await search.GET(query())).status,200);
  const fs=require('node:fs');
  for(const p of ['app/api/checkout/route.ts','app/api/checkout/start/route.ts']) assert.doesNotMatch(fs.readFileSync(p,'utf8'),/consumeClientTraffic/);
});
