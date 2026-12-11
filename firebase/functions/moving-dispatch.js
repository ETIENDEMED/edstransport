const {FieldValue} = require('firebase-admin/firestore');
const {HttpsError,onCall} = require('firebase-functions/v2/https');

const staff = auth => auth.token.driverAdmin === true || auth.token.dispatcher === true;
const moveId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const driverId = /^[A-Za-z0-9_-]{1,128}$/;
const assetId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const assetStatuses = ['available','maintenance','inactive'];
const finalStatuses = new Set(['cancelled','completed']);
const albertaDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Edmonton',dateStyle:'short'});
const stamp = () => FieldValue.serverTimestamp();

function fail(code,message) {
  throw new HttpsError(code,message);
}

const assignmentRef = (db,id) => db.doc('movingAssignments/'+id);
const assetRef = (db,id) => db.doc('movingFleet/'+id);
const jobRef = (db,uid,id) => db.doc('drivers/'+uid+'/movingJobs/'+id);

function assetIsValid(id) {
  return typeof id === 'string' && id.length <= 60 && assetId.test(id);
}

function ids(values,isValid,max) {
  if (!Array.isArray(values) || values.length > max || new Set(values).size !== values.length || !values.every(isValid)) {
    fail('invalid-argument','Check the selected crew and equipment.');
  }
  return [...values].sort();
}

function reservations(db,day,movers,assets) {
  return [
    ...movers.map(id=>db.doc('movingResourceDays/'+day+'__crew__'+id)),
    ...assets.map(id=>db.doc('movingResourceDays/'+day+'__asset__'+id))
  ];
}

function movingDispatch(db,region) {
  function call(handler,allowed) {
    return onCall({region},async request=>{
      if (!request.auth) fail('unauthenticated','Sign in to continue.');
      if (!allowed(request.auth)) fail('permission-denied','Your account cannot perform this dispatch action.');
      return handler(request.data || {});
    });
  }

  const saveMovingAsset = call(async data=>{
    const {id,kind,status} = data;
    const label = typeof data.label === 'string' ? data.label.trim() : '';
    const reference = typeof data.reference === 'string' ? data.reference.trim() : '';
    if (!assetIsValid(id) || !label || label.length > 90 || reference.length > 60 ||
        !['vehicle','equipment'].includes(kind) || !assetStatuses.includes(status)) {
      fail('invalid-argument','Enter a valid fleet item name, ID, type and status.');
    }
    const ref = assetRef(db,id);
    await db.runTransaction(async tx=>{
      const prior = (await tx.get(ref)).data();
      if (prior && prior.kind !== kind) fail('failed-precondition','The fleet item type cannot be changed.');
      if (prior?.reservedCount > 0 && status !== 'available') {
        fail('failed-precondition','Reassign this item on its open moves before taking it out of service.');
      }
      tx.set(ref,{kind,label,reference,status,updatedAt:stamp()},{merge:true});
    });
    return {id};
  },auth=>auth.token.driverAdmin === true);

  const assignMovingCrew = call(async data=>{
    const {id,vehicleId,expectedVersion} = data;
    if (typeof id !== 'string' || !moveId.test(id) || (vehicleId !== '' && !assetIsValid(vehicleId)) ||
        !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      fail('invalid-argument','Choose a valid moving request and vehicle.');
    }
    const moverIds = ids(data.moverIds,value=>typeof value === 'string' && driverId.test(value),6);
    const equipmentIds = ids(data.equipmentIds,assetIsValid,12);
    if (!moverIds.length || equipmentIds.includes(vehicleId)) fail('invalid-argument','Select at least one crew member and valid equipment.');
    const assetIds = [...equipmentIds,...(vehicleId ? [vehicleId] : [])];
    const move = db.doc('movingRequests/'+id);
    const assignment = assignmentRef(db,id);
    return db.runTransaction(async tx=>{
      const [record,existing] = await tx.getAll(move,assignment);
      const booking = record.data();
      const prior = existing.data();
      if (booking?.status !== 'confirmed' || !/^\d{4}-\d{2}-\d{2}$/.test(booking.movingDay || '') ||
          booking.movingDay < albertaDay.format(new Date())) {
        fail('failed-precondition','Assign a confirmed move scheduled for today or a future date.');
      }
      if (prior && prior.vehicleId === vehicleId && prior.moverIds.join(',') === moverIds.join(',') &&
          prior.equipmentIds.join(',') === equipmentIds.join(',')) return {version:prior.version};
      if ((prior?.version || 0) !== expectedVersion) fail('failed-precondition','Refresh the assignment before changing it.');
      const locks = reservations(db,booking.movingDay,moverIds,assetIds);
      const oldLocks = prior ? reservations(db,prior.movingDay,prior.moverIds,prior.assetIds) : [];
      const [drivers,fleet,locked,stops] = await Promise.all([
        tx.getAll(...moverIds.map(uid=>db.doc('drivers/'+uid))),
        assetIds.length ? tx.getAll(...assetIds.map(item=>assetRef(db,item))) : [],
        tx.getAll(...locks),
        tx.get(move.collection('stops').orderBy('position').limit(5))
      ]);
      if (drivers.some(doc=>doc.get('active') !== true)) {
        fail('failed-precondition','Select approved drivers or movers.');
      }
      for (const item of fleet) {
        const kind = item.id === vehicleId ? 'vehicle' : 'equipment';
        if (item.get('status') !== 'available' || item.get('kind') !== kind) {
          fail('failed-precondition','One or more fleet items are unavailable.');
        }
      }
      if (locked.some(doc=>doc.exists && doc.get('moveId') !== id)) {
        fail('already-exists','A crew member or fleet item is already reserved for that moving day.');
      }

      const version = expectedVersion + 1;
      tx.set(assignment,{moverIds,vehicleId,equipmentIds,assetIds,movingDay:booking.movingDay,version,status:'confirmed',updatedAt:stamp()});
      for (const lock of oldLocks) {
        if (!locks.some(current=>current.path === lock.path)) tx.delete(lock);
      }
      for (const lock of locks) tx.set(lock,{moveId:id});
      for (const item of prior?.assetIds || []) {
        if (!assetIds.includes(item)) tx.update(assetRef(db,item),{reservedCount:FieldValue.increment(-1)});
      }
      for (const item of assetIds) {
        if (!prior?.assetIds.includes(item)) tx.update(assetRef(db,item),{reservedCount:FieldValue.increment(1)});
      }
      for (const uid of prior?.moverIds || []) {
        if (!moverIds.includes(uid)) tx.delete(jobRef(db,uid,id));
      }
      const labels = fleet.map(item=>item.get('label'));
      const job = {
        serviceName:booking.serviceName || 'Moving service',movingDay:booking.movingDay,
        preferredTime:booking.preferredTime || 'Flexible',status:'confirmed',updatedAt:stamp(),
        pickup:booking.pickup || '',destination:booking.destination || '',items:booking.pickupDetails || '',
        access:booking.access || {},instructions:booking.instructions || '',fleet:labels,
        stops:stops.docs.map(stop=>({address:stop.get('address'),notes:stop.get('notes') || ''}))
      };
      for (const uid of moverIds) tx.set(jobRef(db,uid,id),job);
      return {version};
    });
  },staff);

  return {saveMovingAsset,assignMovingCrew};
}

async function updateAssignment(tx,db,id,assignment,status,booking) {
  if (!assignment) return;
  const closed = finalStatuses.has(status);
  if (status === 'in_progress' || status === 'completed') {
    const crewRefs = assignment.moverIds.map(uid=>db.doc('drivers/'+uid));
    const fleetRefs = assignment.assetIds.map(item=>assetRef(db,item));
    const resources = await tx.getAll(...crewRefs,...fleetRefs);
    const crew = resources.slice(0,crewRefs.length);
    const fleet = resources.slice(crewRefs.length);
    if (status === 'in_progress') {
      if (crew.some(doc=>doc.get('active') !== true || doc.get('busy')) ||
          fleet.some(doc=>doc.get('status') !== 'available' || doc.get('activeMoveId'))) {
        fail('failed-precondition','Assigned crew or equipment is unavailable. Contact dispatch.');
      }
      for (const doc of crew) tx.update(doc.ref,{busy:true,currentMovingId:id});
      for (const doc of fleet) tx.update(doc.ref,{activeMoveId:id});
    } else {
      for (const doc of crew) {
        if (doc.get('currentMovingId') === id) tx.update(doc.ref,{busy:false,currentMovingId:FieldValue.delete()});
      }
      for (const doc of fleet) {
        if (doc.get('activeMoveId') === id) tx.update(doc.ref,{activeMoveId:FieldValue.delete()});
      }
    }
  }
  tx.update(assignmentRef(db,id),{status,updatedAt:stamp()});
  for (const uid of assignment.moverIds) {
    const job = jobRef(db,uid,id);
    const state = {status,updatedAt:stamp()};
    if (closed) {
      tx.set(job,{...state,movingDay:assignment.movingDay,serviceName:booking.serviceName || 'Moving service'});
    } else {
      tx.update(job,state);
    }
  }
  if (!closed) return;
  for (const lock of reservations(db,assignment.movingDay,assignment.moverIds,assignment.assetIds)) tx.delete(lock);
  for (const item of assignment.assetIds) tx.update(assetRef(db,item),{reservedCount:FieldValue.increment(-1)});
}

module.exports = {movingDispatch,assignmentRef,updateAssignment};
