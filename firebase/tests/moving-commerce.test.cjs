const assert = require('node:assert/strict');
const {after,test} = require('node:test');
const {randomUUID} = require('node:crypto');
const {createRequire} = require('node:module');
const useFunctions = createRequire(require.resolve('../functions/package.json'));
const {initializeApp,deleteApp} = useFunctions('firebase-admin/app');
const {getFirestore} = useFunctions('firebase-admin/firestore');
const {movingCommerce,makeMovingEstimate} = require('../functions/moving-commerce');
const {movingLogistics} = require('../functions/moving-logistics');
const {payments} = require('../functions/payments');

const region='northamerica-northeast1';
const day='2085-07-23';
const estimate={amountCents:26000,taxCents:1300,totalCents:27300};
const rate={id:'local',active:true,baseBySize:{'Two-bedroom property':20000},perStopCents:1000,addonCents:{packing:5000}};
const customer={uid:'commerce-customer',token:{email_verified:true}};
const stranger={uid:'commerce-other',token:{email_verified:true}};
const admin={uid:'commerce-admin',token:{driverAdmin:true,paymentAdmin:true}};
const dispatcher={uid:'commerce-dispatch',token:{dispatcher:true}};
const data={
  kind:'quote',serviceId:rate.id,movingDay:day,preferredTime:'Morning',pickup:'1 Test Road, Red Deer',
  destination:'2 Test Road, Penhold',propertyType:'House',propertySize:'Two-bedroom property',
  stops:[{address:'3 Sample Road, Springbrook',notes:'Pick up boxes'}],addonIds:['packing'],
  access:{floors:1,staircases:1,elevator:'Unknown',parking:'Available',distance:'Under 25 m'},
  contactName:'Sample customer',contact:'customer@example.test',pickupDetails:'A sofa'
};

let app;
after(async()=>{if(app) await deleteApp(app);});

test('estimates calculate cents and leave unpriced selections for manual review',()=>{
  assert.deepEqual(makeMovingEstimate(data,rate),estimate);
  assert.equal(makeMovingEstimate({...data,addonIds:['crates']},rate),null);
  assert.equal(makeMovingEstimate({...data,propertySize:'Custom move'},rate),null);
  assert.equal(makeMovingEstimate(data,{...rate,active:false}),null);
});

test('moving estimate, daily capacity, agreement and payment use authoritative Firestore records',async()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^(127\.0\.0\.1|localhost):\d+$/);
  const projectId=process.env.GCLOUD_PROJECT||'demo-eds';
  assert.match(projectId,/^demo-/);
  app=initializeApp({projectId},'moving-commerce-test');
  const db=getFirestore(app);
  const commerce=movingCommerce(db,region), booking=movingLogistics(db,region), money=payments(db,region);
  const saveRate=(who,entry)=>commerce.saveMovingRate.run({auth:who,data:entry});
  await assert.rejects(saveRate(dispatcher,rate),{code:'permission-denied'});
  await assert.rejects(saveRate(admin,{...rate,addonCents:{packing:12.34}}),{code:'invalid-argument'});
  await saveRate(admin,rate);

  const check=date=>commerce.checkMovingDay.run({data:{day:date}});
  const capacity=(date,count)=>commerce.saveMovingCapacity.run({auth:admin,data:{day:date,capacity:count}});
  await assert.rejects(check('2085-02-31'),{code:'invalid-argument'});
  assert.deepEqual(await check(day),{status:'by_request'});
  assert.deepEqual(await capacity(day,1),{day,reserved:0});
  assert.deepEqual(await check(day),{status:'available'});
  const a=randomUUID(),b=randomUUID();
  const submit=id=>booking.submitMovingBooking.run({auth:customer,data:{...data,id,estimate:{totalCents:1}}});
  const update=(id,status,price={})=>booking.updateMovingBooking.run({auth:dispatcher,data:{id,status,...price}});
  assert.deepEqual((await submit(a)).estimate,estimate);
  assert.deepEqual((await submit(a)).estimate,estimate);
  await submit(b);
  await assert.rejects(update(a,'quoted',{quoteCents:30000,taxBps:-1}),{code:'invalid-argument'});
  for(const id of [a,b]) await update(id,'quoted',{quoteCents:30000,taxBps:500});
  const outcomes=await Promise.allSettled([update(a,'confirmed'),update(b,'confirmed')]);
  assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(outcomes.find(result=>result.status==='rejected').reason.code,'resource-exhausted');
  assert.deepEqual(await check(day),{status:'full'});
  const first=outcomes[0].status==='fulfilled'?a:b;
  const second=first===a?b:a;
  await assert.rejects(capacity(day,0),{code:'failed-precondition'});
  await update(first,'cancelled');
  assert.deepEqual(await check(day),{status:'available'});
  await update(second,'confirmed');

  const quote=(await db.doc('movingRequests/'+second+'/quotes/request').get()).data();
  assert.equal(quote.amountCents,30000);
  assert.equal(quote.taxCents,1500);
  assert.equal(quote.totalCents,31500);
  const agreement=id=>commerce.getMovingAgreement.run({auth:customer,data:{id}});
  await assert.rejects(agreement(second),{code:'failed-precondition'});
  await assert.rejects(commerce.getMovingAgreement.run({data:{id:second}}),{code:'unauthenticated'});
  await assert.rejects(commerce.getMovingAgreement.run({auth:stranger,data:{id:second}}),{code:'permission-denied'});
  const publish=body=>commerce.publishMovingAgreement.run({auth:admin,data:{title:'Test agreement',body}});
  const draft=await publish('Staging terms version one.');
  assert.equal((await agreement(second)).version,draft.version);
  const revised=await publish('Staging terms version two.');
  await db.doc('paymentSettings/default').set({methods:['cash'],commissions:{food:1000}});
  const getPayment=(id,auth=customer)=>money.getEdPayment.run({auth,data:{kind:'moving',ref:id}});
  await assert.rejects(getPayment(second),{code:'failed-precondition'});
  await assert.rejects(getPayment(second,stranger),{code:'permission-denied'});
  const accept=version=>commerce.acceptMovingAgreement.run({auth:customer,data:{id:second,version,accepted:true,quoteVersion:quote.version}});
  await assert.rejects(accept(draft.version),{code:'failed-precondition'});
  assert.deepEqual(await accept(revised.version),{accepted:true});
  await publish('Staging terms for subsequent bookings.');
  assert.equal((await agreement(second)).body,'Staging terms version two.');
  assert.deepEqual(await accept(revised.version),{accepted:true});
  const invoice=await getPayment(second.toUpperCase());
  assert.equal(invoice.id,'moving_'+second);
  assert.equal(invoice.totalCents,31500);
  assert.deepEqual(invoice.methods,['cash']);
  const start=await money.beginEdPayment.run({auth:customer,data:{id:invoice.id,method:'cash',tipCents:111}});
  assert.equal(start.status,'awaiting_collection');
  assert.equal((await getPayment(second)).totalCents,31500);
  await assert.rejects(update(second,'cancelled'),{code:'failed-precondition'});
  await assert.rejects(money.voidEdMovingPayment.run({auth:admin,data:{id:invoice.id,reason:'Test'}}),{code:'invalid-argument'});
  await money.confirmEdOffline.run({auth:admin,data:{id:invoice.id,treasury:true,reference:'Staging receipt 1'}});
  assert.equal((await getPayment(second)).status,'paid');
  assert.equal((await money.edPaymentTotals.run({auth:admin})).gross,31500);
  await assert.rejects(money.createEdAllocations.run({auth:admin,data:{id:invoice.id}}),{code:'failed-precondition'});
  await money.refundEdPayment.run({auth:admin,data:{id:invoice.id,reason:'Staging offline refund proof'}});
  await update(second,'cancelled');
  assert.equal((await getPayment(second)).status,'refunded');
  assert.deepEqual(await check(day),{status:'available'});

  const legacyDay='2085-07-24';
  const legacy=db.doc('movingRequests/'+randomUUID());
  await legacy.set({status:'confirmed',movingDay:legacyDay,customerId:customer.uid});
  assert.deepEqual(await capacity(legacyDay,1),{day:legacyDay,reserved:1});
  assert.deepEqual(await check(legacyDay),{status:'full'});
  await update(legacy.id,'cancelled');
  assert.deepEqual(await check(legacyDay),{status:'available'});

  const voidId=randomUUID();
  await submit(voidId);
  await update(voidId,'quoted',{quoteCents:10000});
  await update(voidId,'confirmed');
  const terms=await agreement(voidId);
  await commerce.acceptMovingAgreement.run({auth:customer,data:{id:voidId,accepted:true,version:terms.version,quoteVersion:terms.quoteVersion}});
  const unpaid=await getPayment(voidId);
  await money.beginEdPayment.run({auth:customer,data:{id:unpaid.id,method:'cash',tipCents:0}});
  await assert.rejects(money.voidEdMovingPayment.run({auth:dispatcher,data:{id:unpaid.id,reason:'Test',unpaid:true}}),{code:'permission-denied'});
  assert.deepEqual(await money.voidEdMovingPayment.run({auth:admin,data:{id:unpaid.id,reason:'Staging unpaid receipt confirmation',unpaid:true}}),
    {status:'void'});
  await update(voidId,'cancelled');
  assert.equal((await getPayment(voidId)).status,'void');
});
