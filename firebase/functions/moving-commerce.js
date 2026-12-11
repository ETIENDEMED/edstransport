const {randomUUID} = require('node:crypto');
const {FieldValue} = require('firebase-admin/firestore');
const {HttpsError,onCall} = require('firebase-functions/v2/https');
const {requireCustomerAccess} = require('./customer-access');

const stamp = () => FieldValue.serverTimestamp();
const formatDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Edmonton',dateStyle:'short'});
const propertySizes = ['Single item','Studio apartment','One-bedroom property','Two-bedroom property','Three-bedroom property',
  'Four-bedroom property','Five-bedroom or larger property','Commercial property','Custom move'];
const activeStatuses = ['confirmed','in_progress','completed'];
const moveId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const rateId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const limit = 100000000;
const isAmount = amount => Number.isSafeInteger(amount) && amount >= 0 && amount <= limit;

function fail(code,message) {
  throw new HttpsError(code,message);
}

const agreementConfig = db => db.doc('movingSettings/agreement');
const agreementRef = move => move.collection('agreements').doc('accepted');
const quoteRef = move => move.collection('quotes').doc('request');
const ratesRef = (db,id) => db.doc('movingRates/'+id);
const capacityRef = (db,day) => db.doc('movingCapacity/'+day);

function checkDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) fail('invalid-argument','Choose a moving date.');
  const parsed = new Date(day+'T12:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== day ||
      day < formatDay.format(new Date())) fail('invalid-argument','Choose today or a future date in Alberta.');
  return day;
}

function quoteTotals(amountCents,taxBps) {
  const taxCents = Math.round(amountCents*taxBps/10000);
  return {amountCents,taxCents,totalCents:amountCents+taxCents};
}

function makeMovingEstimate(booking,rate) {
  const base = rate?.baseBySize?.[booking.propertySize];
  if (!rate?.active || !isAmount(base) || !base || !isAmount(rate.perStopCents)) return null;
  const extras = booking.addonIds.map(id=>rate.addonCents?.[id]);
  if (extras.some(value=>!isAmount(value))) return null;
  const stops = booking.stops.length*rate.perStopCents;
  const subtotal = base+stops+extras.reduce((sum,value)=>sum+value,0);
  if (!isAmount(subtotal)) return null;
  return quoteTotals(subtotal,500);
}

async function updateCapacity(tx,db,booking,target) {
  const {movingDay,status} = booking;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(movingDay || '')) return;
  const reserving = target === 'confirmed';
  const releasing = target === 'cancelled' && status === 'confirmed';
  if (!reserving && !releasing) return;
  const ref = capacityRef(db,movingDay);
  const record = (await tx.get(ref)).data();
  if (!record) return;
  if (reserving && record.reserved >= record.capacity) {
    fail('resource-exhausted','That moving day is full. Ask the customer to choose a different date.');
  }
  if (releasing && record.reserved === 0) return;
  tx.update(ref,{reserved:FieldValue.increment(reserving ? 1 : -1),updatedAt:stamp()});
}

async function movingBalance(tx,move,record) {
  if (!activeStatuses.includes(record.status)) fail('failed-precondition','ED’S must confirm your moving booking before payment.');
  const [quote,agreement] = await tx.getAll(quoteRef(move),agreementRef(move));
  const price = quote.data();
  if (!price?.version || price.status !== 'quoted' || !isAmount(price.amountCents) || !price.amountCents) {
    fail('failed-precondition','ED’S must issue the final moving price before payment.');
  }
  if (agreement.get('quoteVersion') !== price.version || agreement.get('customerId') !== record.customerId) {
    fail('failed-precondition','Review and accept the moving agreement before payment.');
  }
  return price;
}

function movingCommerce(db,region) {
  function callable(handler,access='customer') {
    return onCall({region},async request=>{
      if (access === 'customer') {
        if (!request.auth) fail('unauthenticated','Sign in to continue.');
        requireCustomerAccess(request.auth);
      }
      if (access === 'admin' && request.auth?.token.driverAdmin !== true) {
        fail('permission-denied','Administrator access is required.');
      }
      return handler(request.data || {},request.auth);
    });
  }

  const checkMovingDay = callable(async data=>{
    const day = checkDay(data.day);
    const record = (await capacityRef(db,day).get()).data();
    return {status:!record ? 'by_request' : record.reserved < record.capacity ? 'available' : 'full'};
  },'public');

  const saveMovingCapacity = callable(async data=>{
    const day = checkDay(data.day);
    if (!Number.isInteger(data.capacity) || data.capacity < 0 || data.capacity > 50) {
      fail('invalid-argument','Enter a daily capacity between 0 and 50 moves.');
    }
    const ref = capacityRef(db,day);
    return db.runTransaction(async tx=>{
      const current = (await tx.get(ref)).data();
      // Count bookings that already existed before capacity was configured for this day.
      const existing = db.collection('movingRequests').where('movingDay','==',day).where('status','in',activeStatuses).limit(51);
      const reserved = current ? current.reserved : (await tx.get(existing)).size;
      if (data.capacity < reserved) fail('failed-precondition','Capacity cannot be lower than the number of confirmed or completed moves.');
      tx.set(ref,{capacity:data.capacity,reserved,updatedAt:stamp()});
      return {day,reserved};
    });
  },'admin');

  const saveMovingRate = callable(async data=>{
    const {id,active,baseBySize,perStopCents,addonCents} = data;
    const validPrices = (table,validKey,max) => table && typeof table === 'object' && !Array.isArray(table) &&
      Object.entries(table).length <= max && Object.entries(table).every(([key,price])=>validKey(key) && isAmount(price));
    if (typeof id !== 'string' || !rateId.test(id) || id.length > 60 || typeof active !== 'boolean' ||
        !validPrices(baseBySize,key=>propertySizes.includes(key),propertySizes.length) ||
        (active && !Object.values(baseBySize).some(price=>price>0)) || !isAmount(perStopCents) ||
        !validPrices(addonCents,key=>rateId.test(key) && key.length<=60,40)) {
      fail('invalid-argument','Enter valid rates for the selected service and property size.');
    }
    await ratesRef(db,id).set({active,baseBySize,perStopCents,addonCents,updatedAt:stamp()});
    return {saved:true};
  },'admin');

  const publishMovingAgreement = callable(async (data,auth)=>{
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    const body = typeof data.body === 'string' ? data.body.trim() : '';
    if (!title || title.length > 100 || !body || body.length > 20000) fail('invalid-argument','Enter the approved agreement title and terms.');
    const ref = agreementConfig(db);
    return db.runTransaction(async tx=>{
      const prior = (await tx.get(ref)).data();
      if (prior?.title === title && prior.body === body) return {version:prior.version};
      const version = randomUUID();
      tx.set(ref,{version,title,body,updatedAt:stamp(),publishedBy:auth.uid});
      return {version};
    });
  },'admin');

  function ownedMove(id) {
    if (typeof id !== 'string' || !moveId.test(id)) fail('invalid-argument','Enter a valid moving reference.');
    return db.doc('movingRequests/'+id.toLowerCase());
  }

  const getMovingAgreement = callable(async (data,auth)=>{
    const move = ownedMove(data.id);
    return db.runTransaction(async tx=>{
      const [booking,quote,accepted] = await tx.getAll(move,quoteRef(move),agreementRef(move));
      if (booking.get('customerId') !== auth.uid) fail('permission-denied','This moving booking is unavailable.');
      const version = quote.get('version');
      if (version && accepted.get('quoteVersion') === version && accepted.get('customerId') === auth.uid) {
        return {accepted:true,title:accepted.get('title'),body:accepted.get('body'),version:accepted.get('version')};
      }
      if (!activeStatuses.includes(booking.get('status')) || !version || !quote.get('amountCents')) {
        fail('failed-precondition','ED’S must confirm the booking and final price before checkout.');
      }
      const terms = (await tx.get(agreementConfig(db))).data();
      if (!terms) fail('failed-precondition','ED’S has not published the moving agreement yet.');
      return {accepted:false,title:terms.title,body:terms.body,version:terms.version,quoteVersion:version,totalCents:quote.get('totalCents')};
    });
  });

  const acceptMovingAgreement = callable(async (data,auth)=>{
    const move = ownedMove(data.id);
    if (data.accepted !== true || typeof data.version !== 'string' || !Number.isSafeInteger(data.quoteVersion)) {
      fail('invalid-argument','Review the agreement and accept the current moving price.');
    }
    return db.runTransaction(async tx=>{
      const [booking,quote,saved,agreement] = await tx.getAll(move,quoteRef(move),agreementRef(move),agreementConfig(db));
      if (booking.get('customerId') !== auth.uid) fail('permission-denied','This moving booking is unavailable.');
      if (saved.get('customerId') === auth.uid && saved.get('quoteVersion') === data.quoteVersion && saved.get('version') === data.version) {
        return {accepted:true};
      }
      if (!activeStatuses.includes(booking.get('status')) || quote.get('version') !== data.quoteVersion ||
          !quote.get('amountCents') || agreement.get('version') !== data.version) {
        fail('failed-precondition','The booking price or agreement changed. Review the latest terms before continuing.');
      }
      tx.set(agreementRef(move),{customerId:auth.uid,version:data.version,quoteVersion:data.quoteVersion,
        title:agreement.get('title'),body:agreement.get('body'),totalCents:quote.get('totalCents'),acceptedAt:stamp()});
      return {accepted:true};
    });
  });

  return {checkMovingDay,saveMovingCapacity,saveMovingRate,publishMovingAgreement,getMovingAgreement,acceptMovingAgreement};
}

module.exports = {movingCommerce,makeMovingEstimate,ratesRef,quoteTotals,updateCapacity,movingBalance,propertySizes};
