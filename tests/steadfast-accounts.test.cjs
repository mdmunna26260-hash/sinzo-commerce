const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const fs = require('node:fs');
const account = loader()('lib/courier-account.ts');

test('old booking claims resolve to primary, malformed account data fails closed', () => {
  assert.equal(account.accountFromClaim(null), 'primary');
  assert.equal(account.accountFromClaim('{"startedAt":"past"}'), 'primary');
  assert.equal(account.accountFromClaim('{"account":"secondary"}'), 'secondary');
  assert.throws(() => account.accountFromClaim('{bad'));
  assert.throws(() => account.accountFromClaim('{"account":"other"}'));
});

test('the two accounts use separate keys for booking and status; missing secondary never falls back', async () => {
  const calls = [];
  const prev = global.fetch;
  const s = { courier: { apiUrl: 'https://courier.invalid', apiKey: 'first-api', secretKey: 'first-secret', secondApiKey: 'second-api', secondSecretKey: 'second-secret' } };
  try {
    global.fetch = async (url, opt) => { calls.push({url, headers:opt.headers}); return {ok:true, json:async () => ({status:200, consignment:{consignment_id:42}, delivery_status:'in_transit'})}; };
    const api = loader({'./settings':{ getSettings:async () => s, envFallback:x => x }})('lib/steadfast.ts');
    await api.createConsignment({ total:100 }, 'secondary');
    await api.checkStatusByConsignment('42', 'secondary');
    await api.checkStatusByTracking('x', 'primary');
    assert.deepEqual(calls.map(x => [x.headers['Api-Key'], x.headers['Secret-Key']]), [
      ['second-api','second-secret'], ['second-api','second-secret'], ['first-api','first-secret'],
    ]);
    s.courier.secondSecretKey = '';
    const missing = await api.createConsignment({ total:100 }, 'secondary');
    assert.equal(missing.configured, false); assert.equal(missing.safeToRetry, true); assert.equal(calls.length, 3);
  } finally { global.fetch = prev; }
});

test('booking claim stores account and blocks cross-account duplicate requests', async () => {
  const rows = new Map(); let release; let sentAccount;
  const wait = new Promise(resolve => release = resolve);
  const db = {
    setting: {
      async create({data}) { if (rows.has(data.key)) throw Object.assign(Error('duplicate'),{code:'P2002'}); rows.set(data.key,data.value); },
      async deleteMany({where}) {rows.delete(where.key)},
      async findUnique({where}) {return rows.has(where.key) ? {value:rows.get(where.key)} : null},
    },
    order: { async findUnique() { return {id:1,code:'ORD-1',status:'CONFIRMED'} }, async update() {}, async updateMany() {} },
  };
  const {bookCourierOrder, bookedCourierAccount} = loader({'./db':{db}, './steadfast':{createConsignment:async (_, a) => { sentAccount = a; await wait; return {ok:true,configured:true,data:{consignment_id:12}} }}})('lib/courier-booking.ts');
  const first = bookCourierOrder(1, 'secondary'); await new Promise(resolve => setImmediate(resolve));
  assert.equal((await bookCourierOrder(1,'primary')).ok,false);
  assert.equal(await bookedCourierAccount(1), 'secondary'); assert.equal(sentAccount,'secondary');
  release(); assert.equal((await first).ok,true);
  rows.delete('security.courier-booking.1');
  await assert.rejects(bookedCourierAccount(1,'Steadfast (Account 2)'), /inconsistent/);
});

test('all courier credentials are masked and masked values preserve existing credentials', () => {
  const {maskAdminSettings,mergeSettingsValue} = loader()('lib/settings-values.ts');
  const original = {apiKey:'primary-secret', secretKey:'primary-secret2', secondApiKey:'secondary-secret', secondSecretKey:'secondary-secret2', stfPassword:'password-long', fraudApiKey:'fraud-secret'};
  const masked = maskAdminSettings({courier:original}).courier;
  for (const key of Object.keys(original)) assert.notEqual(masked[key], original[key], key);
  assert.deepEqual(mergeSettingsValue(original, masked), original);
});

test('booking, admin tracking and storefront tracking route through the recorded account', () => {
  const admin = fs.readFileSync('app/api/admin/orders/[id]/courier/route.ts','utf8');
  const track = fs.readFileSync('app/api/track/courier/route.ts','utf8');
  const bulk = fs.readFileSync('app/api/admin/orders/bulk/route.ts','utf8');
  assert.match(admin, /bookCourierOrder\(id, account\)/);
  assert.match(admin, /bookedCourierAccount\(id, order\.courierName\)/);
  assert.match(bulk, /bookCourierOrder\(id, account\)/);
  assert.match(track, /bookedCourierAccount\(order\.id, order\.courierName\)/);
  assert.match(track, /checkStatusByConsignment\(order\.courierConsignmentId, account\)/);
  assert.match(track, /AmbiguousCourierCode/);
});

test('admin refresh uses the booked account and retains the tracking code', async () => {
  let seen; let write;
  const row = {id:9,status:'SHIPPED',courierName:'Steadfast (Account 2)',courierConsignmentId:'42',courierStatus:'in_review',courierTracking:'{"tracking_code":"TRACK-9"}'};
  const mocks = {
    'next/server':{NextResponse:{json:(body, opts={}) => ({body,status:opts.status || 200})}},
    '@/lib/db':{db:{order:{findUnique:async () => row, update:async x => {write=x.data}}}},
    '@/lib/admin-guard':{requirePerm:async () => ({user:{email:'test@example.invalid'}})},
    '@/lib/steadfast':{checkStatusByConsignment:async (cid, a) => {seen=[cid,a];return {ok:true,data:{delivery_status:'in_transit'}}}},
    '@/lib/courier-booking':{bookedCourierAccount:async ()=>'secondary'},
    '@/lib/auth':{logAudit:async()=>{}}, '@/lib/notify':{emailCustomerStatus:async()=>{}},
    '@/lib/order-mutations':{updateOrder:async()=>{}}, '@/lib/db-ensure':{ensureExtraTables:async()=>{}},
  };
  const route = loader(mocks)('app/api/admin/orders/[id]/courier/route.ts');
  const result = await route.GET(new Request('http://localhost'), {params:Promise.resolve({id:'9'})});
  assert.equal(result.status,200); assert.deepEqual(seen,['42','secondary']);
  assert.equal(JSON.parse(write.courierTracking).tracking_code,'TRACK-9');
});

test('storefront live tracking uses the recorded account and isolates cache by order', async () => {
  let called; let cacheKey;
  const order = {id:9, code:'ORD-9', courierName:'Steadfast (Account 2)', courierConsignmentId:'42', courierTracking:'{}',status:'SHIPPED',items:[]};
  const db = {order:{findMany:async () => [order]}};
  const mocks = {
    'next/server':{NextResponse:{json:(body,opts={})=>({body,status:opts.status || 200})}},
    '@/lib/db':{db}, '@/lib/courier-booking':{bookedCourierAccount:async (id,name)=> {assert.equal(id,9);assert.equal(name,order.courierName);return 'secondary'}},
    '@/lib/steadfast':{
      checkStatusByConsignment:async (cid,account)=>{called=[cid,account];return {ok:true,data:{delivery_status:'in_transit'}}},
      checkStatusByTracking:async()=>({ok:false}), mapSteadfastStatus:()=>({label:'In transit',tone:'info'}),
      readLiveStatus:()=>({raw:'in_transit',label:'In transit',tone:'info',events:[]}),
      cachedLiveBody:(key)=>{cacheKey=key;return null},rememberLiveBody:()=>{},
    },
    '@/lib/slug':{parseOrderCode:()=>null}, '@/lib/auth':{rateLimit:()=>true},
    '@/lib/ua':{getClientIp:()=> 'test'}, '@/lib/phone':{normalizeBDPhone:()=>''},
  };
  const route = loader(mocks)('app/api/track/courier/route.ts');
  const result = await route.GET(new Request('http://localhost/api/track/courier?q=42'));
  assert.equal(result.status,200); assert.deepEqual(called,['42','secondary']);
  assert.equal(cacheKey,'cid:secondary:9:42');
  db.order.findMany = async () => [order,{...order,id:10}];
  const conflict = await route.GET(new Request('http://localhost/api/track/courier?q=42'));
  assert.equal(conflict.status,409); assert.match(conflict.body.error,/multiple orders/);
});

test('packing scanner refuses a duplicated consignment before it can update an order', async () => {
  let writes = 0;
  const mocks = {
    'next/server':{NextResponse:{json:(body,opts={})=>({body,status:opts.status || 200})}},
    '@/lib/db':{db:{order:{findFirst:async()=>null,findMany:async()=>[{id:1},{id:2}],update:async()=>{writes++}}}},
    '@/lib/admin-guard':{requirePerm:async()=>({user:{email:'test@example.invalid'}})},
    '@/lib/auth':{logAudit:async()=>{}}, '@/lib/logs':{logApp:()=>{}}, '@/lib/db-ensure':{ensureExtraTables:async()=>{}},
  };
  const route = loader(mocks)('app/api/admin/scan/route.ts');
  const result = await route.POST(new Request('http://localhost',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:'123456'})}));
  assert.equal(result.status,409); assert.equal(writes,0); assert.match(result.body.error,/full order code/);
});
