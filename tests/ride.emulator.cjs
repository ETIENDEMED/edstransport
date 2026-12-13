// Exercise the actual rules, SDK transactions and exported handlers with synthetic users.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const backend = createRequire(require.resolve('../firebase/functions/package.json'));

const project = 'demo-eds-staging';
const authHost = '127.0.0.1:9099';
const storeHost = '127.0.0.1:8180';
assert.equal(process.env.GCLOUD_PROJECT, project);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, authHost);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, storeHost);

const handlers = backend('./index');
const auth = backend('firebase-admin/auth').getAuth();
const db = backend('firebase-admin/firestore').getFirestore();
const documents = 'projects/' + project + '/databases/(default)/documents';

async function user(claims = {}) {
  const email = randomUUID() + '@example.test';
  const password = randomUUID();
  const {uid} = await auth.createUser({email, password});
  await auth.setCustomUserClaims(uid, claims);
  const res = await fetch('http://' + authHost +
    '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, password, returnSecureToken:true}),
  });
  assert.equal(res.status, 200);
  const {idToken} = await res.json();
  const token = await auth.verifyIdToken(idToken);
  assert.equal(token.uid, uid);
  return {uid, token, idToken};
}

async function request(actor, path, body, expected = 200) {
  const response = await fetch('http://' + storeHost + '/v1/' + documents + path, {
    method: body ? 'POST' : 'GET',
    headers: {'Content-Type':'application/json', Authorization:'Bearer ' + actor.idToken},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  assert.equal(response.status, expected, path + ' ' + (data.error?.status || response.status));
  return data.fields;
}

function write(actor, path, values, timestamp, expected) {
  const fields = Object.fromEntries(Object.entries(values).map(([key,value]) =>
    [key, typeof value === 'number' ? {doubleValue:value} : {stringValue:value}]));
  return request(actor, ':commit', {writes:[{
    update:{name:documents + path, fields},
    updateTransforms:[{fieldPath:timestamp, setToServerValue:'REQUEST_TIME'}],
    currentDocument:{exists:false},
  }]}, expected);
}

test('authenticated ride, access boundaries, offer, live tracking and completion', async t => {
  t.after(() => db.terminate());
  const [rider, other, driver, staff] = await Promise.all([
    user(), user(), user(), user({dispatcher:true}),
  ]);
  const tripId = randomUUID();
  const path = '/trips/' + tripId;
  const position = path + '/live/position';
  const trip = {customerId:rider.uid, category:'ride', service:'Local ride',
    pickup:'Test origin', destination:'Test destination', status:'requested'};
  await write(other, path, trip, 'createdAt', 403);
  await write(rider, path, trip, 'createdAt');
  const returning = await request(rider, path);
  assert.equal(returning.status.stringValue, 'requested');
  await request(other, path, null, 403);
  await request(driver, path, null, 403);
  await request(staff, path);
  const ref = db.doc('drivers/' + driver.uid);
  await ref.set({active:true, busy:false, name:'Test driver', vehicle:'Test vehicle'});
  const call = (name, actor, data) => handlers[name].run({
    auth:{uid:actor.uid, token:actor.token}, data,
  });
  await assert.rejects(call('updateTrip', other, {tripId,status:'cancelled'}),
    {code:'permission-denied'});
  await call('setDriverAvailability', driver, {online:true});
  await handlers.enqueueTrip.run({params:{tripId}});
  const offer = '/drivers/' + driver.uid + '/offers/' + tripId;
  await request(other, offer, null, 403);
  assert.equal((await request(driver, offer)).tripId.stringValue, tripId);
  await call('answerOffer', driver, {tripId,accept:true});
  assert.equal((await request(rider, path)).driverId.stringValue, driver.uid);
  await request(driver, path);
  const gps = {latitude:52.2,longitude:-113.8};
  await write(other, position, gps, 'updatedAt', 403);
  await write(driver, position, gps, 'updatedAt');
  assert.equal((await request(rider, position)).latitude.doubleValue, gps.latitude);
  await request(other, position, null, 403);
  for (const status of ['en_route','in_progress','completed']) {
    await call('updateTrip', driver, {tripId,status});
    assert.equal((await request(rider, path)).status.stringValue, status);
  }
  assert.equal((await db.doc(position.slice(1)).get()).exists, false);
  assert.equal((await ref.get()).get('busy'), false);
  await call('setDriverAvailability', driver, {online:false});
  await write(driver, position, gps, 'updatedAt', 403);
});
