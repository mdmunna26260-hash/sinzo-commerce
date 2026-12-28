const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const fs = require('node:fs');
const account = loader()('lib/courier-account.ts');

test('old booking claims resolve to primary, malformed account data fails closed', () => {
  assert.equal(account.accountFromClaim(null), 'primary');
  assert.equal(account.accountFromClaim('{"startedAt":"past"}'), 'primary');
  assert.equal(account.accountFromClaim('{"account":"secondary"}'), 'secondary');
  assert.equal(account.accountFromClaim('{"account":"tertiary"}'), 'tertiary');
  assert.equal(account.courierAccountLabel('tertiary'), 'Account 3');
  assert.equal(account.isCourierAccount('tertiary'), true);
  assert.throws(() => account.accountFromClaim('{bad'));
  assert.throws(() => account.accountFromClaim('{"account":"other"}'));
});

test('all three accounts use separate keys for booking and status; missing account keys never fall back', async () => {
  const calls = [];
  const prev = global.fetch;
  const s = { courier: { apiUrl: 'https://courier.invalid', apiKey: 'first-api', secretKey: 'first-secret', secondApiKey: 'second-api', secondSecretKey: 'second-secret', thirdApiKey: 'third-api', thirdSecretKey: 'third-secret' } };
  try {
    global.fetch = async (url, opt) => { calls.push({url, headers:opt.headers}); return {ok:true, json:async () => ({status:200, consignment:{consignment_id:42}, delivery_status:'in_transit'})}; };
    const api = loader({'./settings':{ getSettings:async () => s, envFallback:x => x }})('lib/steadfast.ts');
    await api.createConsignment({ total:100 }, 'secondary');
    await api.checkStatusByConsignment('42', 'secondary');
    await api.checkStatusByTracking('x', 'primary');
    await api.createConsignment({ total:100 }, 'tertiary');
    await api.checkStatusByConsignment('42', 'tertiary');
    await api.checkStatusByTracking('x', 'tertiary');
    assert.deepEqual(calls.map(x => [x.headers['Api-Key'], x.headers['Secret-Key']]), [
      ['second-api','second-secret'], ['second-api','second-secret'], ['first-api','first-secret'],
      ['third-api','third-secret'], ['third-api','third-secret'], ['third-api','third-secret'],
    ]);
    s.courier.secondSecretKey = '';
    const missing = await api.createConsignment({ total:100 }, 'secondary');
    assert.equal(missing.configured, false); assert.equal(missing.safeToRetry, true);
    s.courier.thirdSecretKey = '';
    const missingThird = await api.createConsignment({ total:100 }, 'tertiary');
    assert.equal(missingThird.configured, false); assert.equal(missingThird.safeToRetry, true);
    assert.equal((await api.checkStatusByConsignment('42', 'tertiary')).configured, false);
    await assert.rejects(api.steadfastCfg('unexpected'), /Invalid Steadfast account/);
    assert.equal(calls.length, 6);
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
  const original = {apiKey:'primary-secret', secretKey:'primary-secret2', secondApiKey:'secondary-secret', secondSecretKey:'secondary-secret2', thirdApiKey:'third-secret', thirdSecretKey:'third-secret2', stfPassword:'password-long', fraudApiKey:'fraud-secret'};
  const masked = maskAdminSettings({courier:original}).courier;
  for (const key of Object.keys(original)) assert.notEqual(masked[key], original[key], key);
  assert.deepEqual(mergeSettingsValue(original, masked), original);
});

test('third courier and Turnstile secrets are all masked together', () => {
  const { maskAdminSettings } = loader()('lib/settings-values.ts');
  const source = { courier: { thirdApiKey: 'third-key-secret', thirdSecretKey: 'third-secret-key' }, integrations: { turnstileSecretKey: 'turnstile-secret-key' } };
  const masked = maskAdminSettings(source);
  assert.notEqual(masked.courier.thirdApiKey, source.courier.thirdApiKey);
  assert.notEqual(masked.courier.thirdSecretKey, source.courier.thirdSecretKey);
  assert.notEqual(masked.integrations.turnstileSecretKey, source.integrations.turnstileSecretKey);
});

test('booking, admin tracking and storefront tracking route through the recorded account', () => {
  const admin = fs.readFileSync('app/api/admin/orders/[id]/courier/route.ts','utf8');
  const track = fs.readFileSync('app/api/track/courier/route.ts','utf8');
  const bulk = fs.readFileSync('app/api/admin/orders/bulk/route.ts','utf8');
  const lib = fs.readFileSync('lib/courier-tracking.ts','utf8');
  assert.match(admin, /bookCourierOrder\(id, account\)/);
  // Status reads moved into lib/courier-tracking so the scheduler, the admin button and the
  // storefront cannot disagree; both callers must go through it.
  assert.match(admin, /syncOrderCourier\(order, g\.user\.email\)/);
  assert.match(bulk, /bookCourierOrder\(id, account\)/);
  assert.match(track, /liveForOrder\(order, \{ force \}\)/);
  assert.match(lib, /bookedCourierAccount\(order\.id, order\.courierName\)/);
  assert.match(lib, /checkStatusByConsignment\(cid, account\)/);
  assert.match(track, /AmbiguousCourierCode/);
  // A delivered parcel must go through updateOrder (atomic stock), never a bare db.update.
  assert.match(lib, /await updateOrder\(order\.id, \{ courierStatus: snapshot\.raw, courierTracking: tracking, status: "DELIVERED"/);
});

test('admin refresh keeps the booking tracking code and writes the merged snapshot', async () => {
  let write; let synced;
  const row = {id:9,code:'ORD-9',status:'SHIPPED',courierName:'Steadfast (Account 2)',courierConsignmentId:'42',courierStatus:'in_review',courierTracking:'{"tracking_code":"TRACK-9"}'};
  const mocks = {
    'next/server':{NextResponse:{json:(body, opts={}) => ({body,status:opts.status || 200})}},
    '@/lib/db':{db:{order:{findUnique:async () => row, update:async x => {write=x.data}}}} ,
    '@/lib/admin-guard':{requirePerm:async () => ({user:{email:'test@example.invalid'}})},
    '@/lib/courier-tracking':{syncOrderCourier:async (order, actor) => {synced=[order.id,actor];return {ok:true,configured:true,changed:true,live:{raw:'in_transit',label:'In Transit',events:[]}}}},
    '@/lib/auth':{logAudit:async()=>{}}, '@/lib/notify':{emailCustomerStatus:async()=>{}},
    '@/lib/courier-booking':{bookCourierOrder:async()=>({ok:false,configured:true,error:'not used'})},
  };
  const route = loader(mocks)('app/api/admin/orders/[id]/courier/route.ts');
  const result = await route.GET(new Request('http://localhost'), {params:Promise.resolve({id:'9'})});
  assert.equal(result.status,200);
  assert.deepEqual(synced,[9,'test@example.invalid']);
  assert.equal(result.body.data.delivery_status,'in_transit');
  assert.equal(result.body.changed,true);
});

test('storefront live tracking delegates to the shared tracker and still refuses an ambiguous courier code', async () => {
  let seenForce;
  const order = {id:9, code:'ORD-9', courierName:'Steadfast (Account 2)', courierConsignmentId:'42', courierTracking:'{}',status:'SHIPPED',items:[]};
  const db = {order:{findMany:async () => [order]}};
  const mocks = {
    'next/server':{NextResponse:{json:(body,opts={})=>({body,status:opts.status || 200})}},
    '@/lib/db':{db},
    '@/lib/courier-tracking':{liveForOrder:async (o, opts) => { seenForce=[o.id,opts.force]; return {
      snapshot:{raw:'in_transit',label:'In Transit',tone:'info',phase:2,events:[{label:'In Transit',at:null,location:null}],trackingCode:'TRACK-9',consignmentId:'42',updatedAt:null,source:'consignment',syncedAt:'2026-12-26T10:00:00.000Z'},
      cached:false, checkedAt:'2026-12-26T10:00:00.000Z', configured:true } }},
    '@/lib/steadfast':{
      checkStatusByConsignment:async()=>({ok:false}), checkStatusByTracking:async()=>({ok:false}),
      mapSteadfastStatus:()=>({label:'In transit',tone:'info'}), readLiveStatus:()=>null,
      cachedLiveBody:()=>null, rememberLiveBody:()=>{}, courierPhase:()=>2,
    },
    '@/lib/slug':{parseOrderCode:()=>null}, '@/lib/auth':{rateLimit:()=>true},
    '@/lib/ua':{getClientIp:()=> 'test'}, '@/lib/phone':{normalizeBDPhone:()=>''},
  };
  const route = loader(mocks)('app/api/track/courier/route.ts');
  const result = await route.GET(new Request('http://localhost/api/track/courier?q=42'));
  assert.equal(result.status,200); assert.deepEqual(seenForce,[9,false]);
  assert.equal(result.body.source,'steadfast');
  assert.equal(result.body.phase,2);
  assert.equal(result.body.status,'In Transit');
  assert.equal(result.body.live.events.length,1);
  const refreshed = await route.GET(new Request('http://localhost/api/track/courier?q=42&refresh=1'));
  assert.deepEqual(seenForce,[9,true]);
  assert.equal(refreshed.status,200);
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

test('account 3 booking is persisted, prevents duplicate cross-account bookings, and fails closed for missing/mismatched claims', async () => {
  const rows = new Map(); let bookingAccount, saved;
  const db = {
    setting: {
      create: async ({data}) => { if (rows.has(data.key)) throw Object.assign(Error('duplicate'),{code:'P2002'}); rows.set(data.key,data.value); },
      deleteMany: async ({where}) => rows.delete(where.key),
      findUnique: async ({where}) => rows.has(where.key) ? {value:rows.get(where.key)} : null,
    },
    order: { findUnique: async () => ({id:23,code:'ORD-1023',status:'CONFIRMED'}), update: async ({data}) => {saved=data}, updateMany: async () => {} },
  };
  const mod = loader({'./db':{db},'./steadfast':{createConsignment: async (_,account) => {bookingAccount=account;return {ok:true,configured:true,data:{consignment_id:42}}}}})('lib/courier-booking.ts');
  assert.equal((await mod.bookCourierOrder(23,'tertiary')).ok,true);
  assert.equal(bookingAccount,'tertiary'); assert.equal(saved.courierName,'Steadfast (Account 3)');
  assert.equal(await mod.bookedCourierAccount(23,saved.courierName),'tertiary');
  assert.equal((await mod.bookCourierOrder(23,'secondary')).ok,false);
  await assert.rejects(mod.bookedCourierAccount(23,'Steadfast (Account 2)'), /inconsistent/);
  await assert.rejects(mod.bookedCourierAccount(23,'Steadfast (Account 1)'), /inconsistent/);
  rows.delete('security.courier-booking.23');
  await assert.rejects(mod.bookedCourierAccount(23,'Steadfast (Account 3)'), /inconsistent/);
  assert.equal(await mod.bookedCourierAccount(23,'Steadfast'), 'primary');
});

test('account 3 setup is masked, saved separately and selectable in all existing UI entry points', () => {
  const settings = fs.readFileSync('app/admin/(panel)/settings/client.tsx','utf8');
  const picker = fs.readFileSync('components/admin/courier-account-picker.tsx','utf8');
  const list = fs.readFileSync('app/admin/(panel)/orders/client.tsx','utf8');
  const detail = fs.readFileSync('app/admin/(panel)/orders/[id]/client.tsx','utf8');
  assert.match(settings, /k="thirdApiKey".*type="password"/); assert.match(settings, /k="thirdSecretKey".*type="password"/);
  assert.match(settings, /CourierTestBadge account="tertiary"/);
  assert.match(picker, /finish\("tertiary"\).*Account 3/);
  assert.match(list, /courierAccountLabel\(account\)/); assert.match(detail, /courierAccountLabel\(account\)/);
  const vals = loader()('lib/settings-values.ts');
  const original = { apiKey:'first-key-123', secretKey:'first-secret-456', thirdApiKey:'third-key-123', thirdSecretKey:'third-secret-456' };
  const masked = vals.maskAdminSettings({ courier: original }).courier;
  assert.notEqual(masked.thirdApiKey, original.thirdApiKey); assert.notEqual(masked.thirdSecretKey, original.thirdSecretKey);
  assert.deepEqual(vals.mergeSettingsValue(original, {...masked, thirdApiKey:'replacement-third-key'}), {...original,thirdApiKey:'replacement-third-key'});
  const publicSettings = loader({'next/cache':{unstable_cache: fn=>fn,revalidateTag(){}}, './db':{db:{}}})('lib/settings.ts').publicSettings;
  assert.equal(JSON.stringify(publicSettings({courier:original})).includes('third-secret-456'),false);
});

test('account 3 connection test route validates slot and never exposes credentials', async () => {
  const seen = [];
  const mocks = {
    'next/server':{NextResponse:{json:(body,opts={})=>({body,status:opts.status || 200})}},
    '@/lib/admin-guard':{requirePerm:async()=>({user:{email:'staff@example.invalid'}})},
    '@/lib/steadfast':{steadfastCfg:async a=>{seen.push(['cfg',a]);return {configured:true,apiUrl:'https://courier.invalid',apiKey:'private',secretKey:'private-secret'}},testConnection:async a=>{seen.push(['test',a]);return {ok:true,detail:'ok'}}},
  };
  const route = loader(mocks)('app/api/admin/courier/test/route.ts');
  const req = account => new Request('http://localhost',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({account})});
  const result = await route.POST(req('tertiary'));
  assert.equal(result.status,200); assert.deepEqual(seen,[['cfg','tertiary'],['test','tertiary']]);
  assert.doesNotMatch(JSON.stringify(result.body), /private/);
  assert.equal((await route.POST(req('other'))).status,400);
});

test('account 3 storefront tracking calls the recorded merchant and separates its cache', async () => {
  let called, key;
  const order = {id:27, code:'ORD-1027', courierName:'Steadfast (Account 3)', courierConsignmentId:'42', courierTracking:'{}',status:'SHIPPED',items:[]};
  const mocks = {
    './db':{db:{order:{findMany:async()=>[order]}}},
    './courier-booking':{bookedCourierAccount:async()=> 'tertiary'},
    './steadfast':{
      checkStatusByConsignment:async (cid,a)=>{called=[cid,a];return {ok:true,data:{delivery_status:'in_transit'}}},
      checkStatusByTracking:async()=>({ok:false}), statusByInvoice:async()=>({ok:false}),
      trackingsByInvoice:async()=>({ok:true,data:{tracking:[{text:'Parcel received at hub.',created_at:'2026-12-26 10:00:00'}]}}),
      statusWithReturnByConsignment:async()=>({ok:false}),
      mapSteadfastStatus:(raw)=>({label: raw === 'in_transit' ? 'In Transit' : raw, tone:'info'}),
      readLiveStatus:(json)=>(json?.tracking
        ? {raw:null,label:'Parcel received at hub.',tone:'info',events:[{label:'Parcel received at hub.',at:'2026-12-26 10:00:00',location:null}]}
        : {raw:'in_transit',label:'In Transit',tone:'info',events:[]}),
      courierPhase:()=>2, cachedLiveBody:k=>{key=k;return null}, rememberLiveBody:()=>{},
    },
    './order-mutations':{updateOrder:async()=>{}}, './auth':{logAudit:async()=>{}},
    './notify':{emailCustomerStatus:async()=>{}}, './deploy-channel':{deployChannel:()=> 'vps'},
  };
  const tracker = loader(mocks)('lib/courier-tracking.ts');
  const live = await tracker.liveForOrder(order);
  assert.equal(live.snapshot.source,'consignment');
  assert.deepEqual(called,['42','tertiary']);
  // The cache key carries the account, so Account 1's answer can never be served for Account 3.
  assert.equal(key,'ord:tertiary:27:42');
  assert.equal(live.snapshot.events.length,1);
  assert.equal(live.snapshot.phase,2);
});
