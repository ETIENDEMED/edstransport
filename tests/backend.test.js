const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {compileFunction} = require('node:vm');
const {normalizePostal, zoneFor, routeFare} = require('../firebase/functions/ride-fares');

test('postal codes normalize and ambiguous addresses have no zone', () => {
  const zones = {T4N1A1: 'red-deer-north'};
  assert.equal(normalizePostal('t4n-1a1'), 'T4N1A1');
  assert.equal(normalizePostal('K1A 0B1'), null);
  assert.equal(zoneFor('', 'Main St T4N 1A1', zones), 'red-deer-north');
  assert.equal(zoneFor('T4N1A1', 'T4N 1A2', zones), null);
  assert.equal(zoneFor('', 'T4N1A1 and T4N1A2', zones), null);
});

for (const [a,b,base,minimum,local,regional] of [
  ['springbrook','penhold',700,false,0,0],
  ['red-deer-north','red-deer-south',1500,false,200,0],
  ['lacombe','red-deer-north',2500,true,0,500],
  ['yyc','penhold',17500,true,0,0],
  ['other','springbrook',null,false,0,0],
]) {
  test(`fare in both directions between ${a} and ${b}`, () => {
    for (const [from,to] of [[a,b],[b,a]]) {
      assert.deepEqual(routeFare(from,to), {from,to,routeBaseCents:base,minimum,
        redDeerPickupCents:local,regionalSurchargeCents:regional});
    }
  });
}

// Load the actual handlers with per-test dependencies, without initializing Firebase.
function load(name, deps) {
  const filename = require.resolve('../firebase/functions/' + name);
  const module = {exports:{}};
  compileFunction(readFileSync(filename,'utf8'), ['require','exports','module'], {filename})(
    key => {
      assert.ok(Object.hasOwn(deps,key), 'Missing test dependency ' + key);
      return deps[key];
    }, module.exports, module);
  return module.exports;
}

function fixture(status, driver = {}) {
  const docs = {
    'trips/t': {status, driverId: status === 'requested' ? null : 'd', marketOrderId:'m'},
    'drivers/d': {active:true, currentTripId:'t', ...driver},
    'dispatchQueue/t': {},
    'marketOrders/m': {},
    'trips/t/live/position': {},
  };
  const collection = name => ({doc: id => {
    const path = name + '/' + id;
    return {id,path,collection: sub => collection(path + '/' + sub)};
  }});
  const db = {collection, runTransaction: fn => fn({
    get: ref => ({exists:ref.path in docs, data:()=>docs[ref.path]}),
    update: (ref,data) => Object.assign(docs[ref.path],data),
    delete: ref => delete docs[ref.path],
    set: (ref,data) => { docs[ref.path] = data; },
  })};
  const deps = {
    'node:crypto': require('node:crypto'),
    'firebase-admin/app': {initializeApp() {}},
    'firebase-admin/firestore': {getFirestore:()=>db,
      FieldValue:{serverTimestamp:()=>123,delete:()=>undefined}},
    'firebase-admin/messaging': {},
    'firebase-admin/storage': {},
    'firebase-functions/v2/firestore': {onDocumentUpdated() {}},
    'firebase-functions/v2/scheduler': {},
    'firebase-functions/v2/https': {onCall: (_,fn)=>fn,
      HttpsError: class extends Error {
        constructor(code,message) { super(message); this.code = code; }
      }},
    './marketplace': {marketplace() {}},
    './payments': {payments() {}},
  };
  deps['./driver-management'] = {...load('driver-management',deps),driverManagement() {}};
  const {updateTrip} = load('index',deps);
  return {docs, change: (status,uid='d') => updateTrip({
    auth:uid && {uid,token:{dispatcher:uid==='staff'}},
    data:{tripId:'t',status,driverId:'d'},
  })};
}

test('dispatch through completion releases driver and clears GPS', async () => {
  const {change,docs} = fixture('requested');
  await change('assigned','staff');
  assert.equal(docs['drivers/d'].busy,true);
  assert.equal(docs['dispatchQueue/t'],undefined);
  for (const status of ['en_route','in_progress','completed']) {
    await change(status);
    assert.equal(docs['trips/t'].status,status);
    assert.equal(docs['marketOrders/m'].deliveryStatus,status);
  }
  assert.equal(docs['drivers/d'].busy,false);
  assert.equal(docs['trips/t/live/position'],undefined);
  assert.equal(docs['drivers/d/ledger/trip_t'].type,'completed_ride');
  const before = structuredClone(docs);
  await change('completed');
  assert.deepEqual(docs,before);
});

test('staff cancellation removes tracking without crediting completion', async () => {
  const {change,docs} = fixture('assigned');
  await change('cancelled','staff');
  assert.equal(docs['trips/t'].status,'cancelled');
  assert.equal(docs['trips/t/live/position'],undefined);
  assert.equal(docs['drivers/d/ledger/trip_t'],undefined);
});

for (const [start,end,uid,driver,code] of [
  ['assigned','en_route',null,{},'unauthenticated'],
  ['assigned','en_route','other',{},'permission-denied'],
  ['assigned','cancelled','d',{},'permission-denied'],
  ['assigned','completed','d',{},'failed-precondition'],
  ['requested','assigned','staff',{busy:true},'failed-precondition'],
  ['requested','assigned','staff',{active:false},'failed-precondition'],
  ['completed','assigned','staff',{},'failed-precondition'],
]) {
  test(`reject ${start} to ${end} by ${uid} ${JSON.stringify(driver)}`, async () => {
    const {change,docs} = fixture(start,driver);
    const before = structuredClone(docs);
    await assert.rejects(change(end,uid),{code});
    assert.deepEqual(docs,before);
  });
}
