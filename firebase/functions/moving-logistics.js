const {FieldValue} = require('firebase-admin/firestore');
const {onCall,HttpsError} = require('firebase-functions/v2/https');
const {requireCustomerAccess} = require('./customer-access');
const {assignmentRef,updateAssignment} = require('./moving-dispatch');
const {makeMovingEstimate,ratesRef,quoteTotals,updateCapacity,propertySizes} = require('./moving-commerce');
const defaults = require('./moving-catalog.json');

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const dayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Edmonton',dateStyle:'short'});
const transitions={
  requested:['pending_quote','cancelled'],pending_quote:['quoted','cancelled'],
  quoted:['confirmed','pending_quote','cancelled'],confirmed:['in_progress','cancelled'],
  in_progress:['completed'],completed:[],cancelled:[]
};
const editable=new Set(['requested','pending_quote','quoted']);
const staff=auth=>auth.token.driverAdmin===true||auth.token.dispatcher===true;
const fail=(code,message)=>{throw new HttpsError(code,message);};
const catalogue=db=>db.doc('movingSettings/catalog');

function text(value,max,label,required=true){
  const trimmed=typeof value==='string'?value.trim():'';
  if ((required&&!trimmed)||trimmed.length>max) fail('invalid-argument','Check '+label+'.');
  return trimmed;
}
function identifier(value){
  if(typeof value!=='string'||value.length>60||!slug.test(value)) fail('invalid-argument','Choose a valid category or option.');
  return value;
}
function day(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('invalid-argument','Choose a valid moving date.');
  const parsed=new Date(value+'T12:00:00Z');
  if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value) fail('invalid-argument','Choose a valid moving date.');
  return value;
}
function controlled(record,key,values,label){
  if(!values.includes(record?.[key])) fail('invalid-argument','Choose '+label+'.');
  return record[key];
}
function address(value){
  const line=text(value,250,'the address');
  if(line.length<6||!/[\p{L}]/u.test(line)) fail('invalid-argument','Enter a street address or named location and community.');
  return line;
}
function stopAddress(stop){
  return {address:address(stop?.address), notes:text(stop?.notes,160,'stop instructions',false)};
}

function normalizeRequest(data,catalog){
  const serviceId=identifier(data.serviceId);
  const service=catalog.services.find(entry=>entry.id===serviceId&&entry.active);
  if(!service) fail('failed-precondition','This moving service is unavailable. Choose another service.');
  const movingDay=day(data.movingDay);
  const preferredTime=controlled(data,'preferredTime',['Flexible','Morning','Afternoon','Evening'],'a preferred time');
  const propertySize=controlled(data,'propertySize',propertySizes,'a property size');
  const propertyType=controlled(data,'propertyType',['House','Apartment or condo','Office or commercial space','Storage unit','Other'],'a property type');
  const access=data.access||{};
  const stops=data.stops??[];
  const addonIds=data.addonIds??[];
  if(!Array.isArray(stops)||stops.length>5||!Array.isArray(addonIds)||addonIds.length>12||
    new Set(addonIds).size!==addonIds.length) fail('invalid-argument','Check your stops and additional services.');
  const addons=addonIds.map(id=>{
    const item=catalog.addons.find(entry=>entry.id===id&&entry.active);
    if(!item) fail('failed-precondition','An additional service is unavailable. Review your selections.');
    return item.name;
  });
  const contact=text(data.contact,120,'your contact information');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)&&!/^(?:\+?1)?\d{10}$/.test(contact.replace(/[ ().-]/g,''))) {
    fail('invalid-argument','Enter an email address or a Canadian phone number.');
  }
  const count=(field,max)=>{
    const value=access[field];
    if(!Number.isInteger(value)||value<0||value>max) fail('invalid-argument','Check the '+field+' field.');
    return value;
  };
  return {
    serviceId,serviceName:service.name,movingDay,preferredTime,propertyType,propertySize,
    pickup:address(data.pickup),destination:address(data.destination),stops:stops.map(stopAddress),
    access:{floors:count('floors',200),staircases:count('staircases',200),
      elevator:controlled(access,'elevator',['Unknown','Available','Unavailable'],'elevator availability'),
      parking:controlled(access,'parking',['Unknown','Available','Restricted','Unavailable'],'parking availability'),
      distance:controlled(access,'distance',['Unknown','Under 25 m','25 to 50 m','Over 50 m'],'the parking distance'),
      restrictions:text(access.restrictions,400,'access restrictions',false)},
    addonIds,addons,contact,contactName:text(data.contactName,100,'your name'),
    pickupDetails:text(data.pickupDetails,600,'what needs moving'),instructions:text(data.instructions,600,'special instructions',false),
    kind:controlled(data,'kind',['quote','booking'],'the request type')
  };
}

function cleanCatalog(section,entry){
  const id=identifier(entry?.id);
  if(typeof entry.active!=='boolean') fail('invalid-argument','Choose whether the item is active.');
  const value={id,name:text(entry.name,90,'the name'),active:entry.active};
  if(section==='services'){
    value.description=text(entry.description,220,'the description');
    value.icon=controlled(entry,'icon',['home','building','briefcase','pin','route','box','book','people','tool','tag','clock'],'an icon');
  }
  if(section==='areas'||section==='destinations'){
    value.boundary=text(entry.boundary,250,'the boundary',false);
    if(!Array.isArray(entry.postalCodes)||entry.postalCodes.length>100) fail('invalid-argument','Add up to 100 postal codes or prefixes.');
    value.postalCodes=[...new Set(entry.postalCodes.map(raw=>{
      const code=text(raw,7,'the postal code').toUpperCase().replace(/ /g,'');
      if(!/^[A-Z]\d[A-Z](?:\d[A-Z]\d)?$/.test(code)) fail('invalid-argument','Enter a postal code or three-character prefix.');
      return code;
    }))];
  }
  return value;
}

function movingLogistics(db,region){
  function call(handler,type='customer'){
    return onCall({region},async request=>{
      const auth=request.auth;
      if(!auth) fail('unauthenticated','Sign in to continue.');
      if(type==='staff'){
        if(!staff(auth)) fail('permission-denied','Dispatch access is required.');
      } else if(type==='customer') requireCustomerAccess(auth);
      return handler(auth,request.data||{});
    });
  }
  const saveMovingCatalog=call(async (auth,data)=>{
    if(auth.token.driverAdmin!==true) fail('permission-denied','Administrator access is required.');
    const section=controlled(data,'section',['services','areas','addons','destinations'],'a catalog section');
    const item=cleanCatalog(section,data.item);
    const ref=catalogue(db);
    await db.runTransaction(async tx=>{
      const snapshot=await tx.get(ref);
      const current=snapshot.data()||defaults;
      const records=current[section];
      if(records.length>=100&&!records.some(entry=>entry.id===item.id)) fail('resource-exhausted','This catalog section is full.');
      const next=records.some(entry=>entry.id===item.id)?records.map(entry=>entry.id===item.id?item:entry):[...records,item];
      tx.set(ref,{...current,[section]:next});
    });
    return {id:item.id};
  },'staff');

  const submitMovingBooking=call(async (auth,data)=>{
    if(typeof data.id!=='string'||!uuid.test(data.id)) fail('invalid-argument','Start a new moving request.');
    const id=data.id.toLowerCase();
    const doc=db.doc('movingRequests/'+id);
    const quoteRef=doc.collection('quotes').doc('request');
    const [catalogSnap]=await db.getAll(catalogue(db));
    const fields=normalizeRequest(data,catalogSnap.data()||defaults);
    const {stops,...booking}=fields;
    const estimate=makeMovingEstimate(fields,(await ratesRef(db,booking.serviceId).get()).data());
    const fingerprint=require('node:crypto').createHash('sha256').update(JSON.stringify(fields)).digest('hex');
    return db.runTransaction(async tx=>{
      const saved=(await tx.get(doc)).data();
      if(saved){
        if(saved.customerId!==auth.uid) fail('permission-denied','This request is unavailable.');
        if(saved.fingerprint===fingerprint) return {id,status:saved.status,...(saved.estimate?{estimate:saved.estimate}:{})};
        if(!editable.has(saved.status)||data.revision!==saved.revision) fail('failed-precondition','Refresh this request before making changes.');
      }
      const today=dayFormat.format(new Date());
      if(fields.movingDay<today || (fields.serviceId==='same-day'&&fields.movingDay!==today)) {
        fail('invalid-argument',fields.serviceId==='same-day'?'Choose today for a same-day move.':'Choose today or a future date in Alberta.');
      }
      const previousStops=saved?await tx.get(doc.collection('stops')):null;
      const status=booking.kind==='quote'?'pending_quote':'requested';
      const revision=(saved?.revision??0)+1;
      const timestamp=FieldValue.serverTimestamp();
      tx.set(doc,{...booking,...(estimate?{estimate}:{}),customerId:auth.uid,status,revision,fingerprint,createdAt:saved?.createdAt||timestamp,updatedAt:timestamp});
      const stopsRef=doc.collection('stops');
      for(const [i,stop] of stops.entries()) tx.set(stopsRef.doc(String(i)),{...stop,position:i});
      for(const old of previousStops?.docs||[]) if(Number(old.id)>=stops.length) tx.delete(old.ref);
      if(booking.kind==='quote') tx.set(quoteRef,{status:'pending',requestedAt:timestamp});
      else if(saved?.kind==='quote') tx.delete(quoteRef);
      tx.create(doc.collection('history').doc(),{status,actor:'customer',createdAt:timestamp});
      return {id,status,...(estimate?{estimate}:{})};
    });
  });

  const updateMovingBooking=call(async (auth,data)=>{
    if(typeof data.id!=='string'||!uuid.test(data.id)) fail('invalid-argument','Choose a moving request.');
    const doc=db.doc('movingRequests/'+data.id.toLowerCase());
    return db.runTransaction(async tx=>{
      const value=(await tx.get(doc)).data();
      if(!value) fail('permission-denied','This request is unavailable.');
      const target=data.status;
      const dispatch=staff(auth);
      const assignment=(await tx.get(assignmentRef(db,doc.id))).data();
      const mover=!dispatch && ['in_progress','completed'].includes(target) && assignment?.moverIds.includes(auth.uid);
      if(mover){
        const driver=await tx.get(db.doc('drivers/'+auth.uid));
        if(driver.get('active')!==true) fail('permission-denied','An approved driver account is required.');
        if(value.status==='confirmed'&&target==='in_progress'&&value.movingDay!==dayFormat.format(new Date())){
          fail('failed-precondition','Ask dispatch to start this move outside its scheduled day.');
        }
      } else if(!dispatch){
        if(value.customerId!==auth.uid) fail('permission-denied','This request is unavailable.');
        requireCustomerAccess(auth);
      }
      if(typeof target!=='string'||!Object.hasOwn(transitions,target)) fail('invalid-argument','Choose a valid status.');
      if(value.status===target&&(dispatch||mover||target==='cancelled')) return {status:target};
      if(!dispatch&&!mover&&(target!=='cancelled'||!editable.has(value.status))) fail('permission-denied','Contact ED’S to change this booking.');
      if(!transitions[value.status]?.includes(target)) fail('failed-precondition','This status change is unavailable.');
      if(target==='confirmed'&&value.movingDay<dayFormat.format(new Date())){
        fail('failed-precondition','Choose a new moving date before confirming this booking.');
      }
      if(target==='cancelled'&&value.status==='confirmed'){
        const payment=(await tx.get(db.doc('payments/moving_'+doc.id))).data();
        if(payment&&!['quoted','refunded','void'].includes(payment.status)){
          fail('failed-precondition','Ask Payments to resolve this moving payment before cancelling the booking.');
        }
      }
      const timestamp=FieldValue.serverTimestamp();
      const revision=(value.revision??0)+1;
      await updateCapacity(tx,db,value,target);
      await updateAssignment(tx,db,doc.id,assignment,target,value);
      if(target==='quoted'){
        const cents=data.quoteCents;
        const taxBps=data.taxBps??500;
        if(!Number.isInteger(cents)||cents<0||cents>100000000||!Number.isInteger(taxBps)||taxBps<0||taxBps>2000){
          fail('invalid-argument','Enter a valid quote amount and tax rate.');
        }
        tx.set(doc.collection('quotes').doc('request'),{status:'quoted',version:revision,
          ...quoteTotals(cents,taxBps),taxBps,updatedAt:timestamp});
      }
      if(target==='pending_quote') tx.set(doc.collection('quotes').doc('request'),{status:'pending',requestedAt:timestamp});
      tx.update(doc,{status:target,updatedAt:timestamp,revision});
      tx.create(doc.collection('history').doc(),{status:target,actor:dispatch?'dispatch':mover?'mover':'customer',createdAt:timestamp});
      return {status:target};
    });
  },'signed-in');

  const requestMovingSupport=call(async (auth,data)=>{
    if(typeof data.id!=='string'||!uuid.test(data.id)||typeof data.supportId!=='string'||!uuid.test(data.supportId)) {
      fail('invalid-argument','Choose a moving request.');
    }
    const booking=db.doc('movingRequests/'+data.id.toLowerCase());
    const ref=booking.collection('support').doc(data.supportId.toLowerCase());
    const message=text(data.message,1000,'your message');
    await db.runTransaction(async tx=>{
      const [request,existing]=await tx.getAll(booking,ref);
      if(request.data()?.customerId!==auth.uid) fail('permission-denied','This request is unavailable.');
      if(existing.exists){
        if(existing.data().message!==message) fail('already-exists','Start a new support request.');
        return;
      }
      tx.create(ref,{message,status:'open',createdAt:FieldValue.serverTimestamp()});
    });
    return {id:ref.id};
  });
  return {saveMovingCatalog,submitMovingBooking,updateMovingBooking,requestMovingSupport};
}

module.exports={movingLogistics,normalizeRequest,cleanCatalog};
