const {FieldValue} = require('firebase-admin/firestore');
const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {requireCustomerAccess} = require('./customer-access');

const albertaDay = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Edmonton',year:'numeric',month:'2-digit',day:'2-digit'});
const requestId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const postalCode = /^T\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/;

async function createMovingRequest(db, auth, data, now=new Date()) {
  if (!auth) throw new HttpsError('unauthenticated','Sign in to request a move.');
  requireCustomerAccess(auth);
  if (typeof data?.id!=='string' || !requestId.test(data.id)) throw new HttpsError('invalid-argument','Start a new moving request.');
  const {movingDay} = data;
  const parsedDay = typeof movingDay==='string' && /^\d{4}-\d{2}-\d{2}$/.test(movingDay) ? new Date(movingDay+'T12:00:00Z') : null;
  if (!parsedDay || !Number.isFinite(parsedDay.getTime()) || parsedDay.toISOString().slice(0,10)!==movingDay) {
    throw new HttpsError('invalid-argument','Choose a valid moving day.');
  }
  const fields = {};
  for (const [key,max] of [['pickup',250],['destination',250],['pickupDetails',300]]) {
    const value = typeof data[key]==='string' ? data[key].trim() : '';
    if (!value || value.length>max) throw new HttpsError('invalid-argument','Check the addresses and moving details.');
    fields[key] = value;
  }
  for (const key of ['pickupPostal','destinationPostal']) {
    if (data[key]===undefined) continue;
    if (typeof data[key]!=='string' || !postalCode.test(data[key])) throw new HttpsError('invalid-argument','Enter valid Alberta postal codes.');
    fields[key] = data[key];
  }
  const contact = typeof data.contact==='string' ? data.contact.trim() : '';
  if (contact.length>120 || (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) &&
      !/^(?:\+?1)?\d{10}$/.test(contact.replace(/[ ().-]/g,'')))) {
    throw new HttpsError('invalid-argument','Enter an email or a Canadian phone number.');
  }
  const id = data.id.toLowerCase();
  const ref = db.collection('movingRequests').doc(id);
  const customerId = auth.uid;
  await db.runTransaction(async tx => {
    const existing = await tx.get(ref);
    if (existing.exists) {
      const saved = existing.data();
      if (saved.customerId===customerId && saved.movingDay===movingDay && saved.contact===contact &&
          [...Object.keys(fields),'pickupPostal','destinationPostal'].every(key=>saved[key]===fields[key])) return;
      throw new HttpsError('already-exists','Start a new moving request to send changed details.');
    }
    if (movingDay < albertaDay.format(now)) throw new HttpsError('invalid-argument','Choose today or a future day in Alberta.');
    tx.create(ref,{
      ...fields, movingDay, customerId, status:'requested',
      contact, createdAt:FieldValue.serverTimestamp()
    });
  });
  return {id};
}

function movingRequests(db,region) {
  return onCall({region}, request=>createMovingRequest(db,request.auth,request.data));
}

module.exports = {movingRequests,createMovingRequest};
