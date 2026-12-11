const assert=require('node:assert/strict');
const {test,after}=require('node:test');
const {randomUUID}=require('node:crypto');
const functionsRequire=require('node:module').createRequire(require.resolve('../functions/package.json'));
const {initializeApp,deleteApp}=functionsRequire('firebase-admin/app');
const {getFirestore}=functionsRequire('firebase-admin/firestore');
const {movingLogistics}=require('../functions/moving-logistics');
const {migrate}=require('../migrations/moving-tier-1.cjs');

let app;
after(async()=>{if(app) await deleteApp(app);});

test('moving quote, duplicate retry, validation, dispatch transitions and support persist in Firestore',async()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^(127\.0\.0\.1|localhost):\d+$/);
  const projectId=process.env.GCLOUD_PROJECT||'demo-eds';
  assert.match(projectId,/^demo-/);
  app=initializeApp({projectId},'moving-tier-test');
  const db=getFirestore(app);
  assert.match(await migrate(db,'up'),/Seeded/);
  assert.match(await migrate(db,'down'),/Removed/);
  assert.match(await migrate(db,'up'),/Seeded/);
  const actions=movingLogistics(db,'northamerica-northeast1');
  const customer={uid:'tier-customer',token:{email_verified:true}};
  const other={uid:'tier-other',token:{email_verified:true}};
  const dispatch={uid:'tier-dispatch',token:{dispatcher:true}};
  const admin={uid:'tier-admin',token:{driverAdmin:true}};
  const id=randomUUID();
  const data={
    id,kind:'quote',serviceId:'residential',movingDay:'2085-07-20',preferredTime:'Afternoon',
    pickup:'1 Test Road, Red Deer',destination:'2 Test Road, Penhold',propertyType:'House',propertySize:'Two-bedroom property',
    stops:[{address:'3 Sample Road, Springbrook',notes:'Pick up boxes'}],addonIds:['packing'],
    access:{floors:1,staircases:1,elevator:'Unknown',parking:'Available',distance:'Under 25 m',restrictions:'Loading bay'},
    contactName:'Sample customer',contact:'customer@example.test',pickupDetails:'Sofa and twelve boxes'
  };
  await assert.rejects(actions.submitMovingBooking.run({auth:customer,data:{...data,pickup:'123'}}),{code:'invalid-argument'});
  await assert.rejects(actions.submitMovingBooking.run({auth:customer,data:{...data,movingDay:'2000-01-01'}}),{code:'invalid-argument'});
  await assert.rejects(actions.submitMovingBooking.run({data}),{code:'unauthenticated'});
  const submit=()=>actions.submitMovingBooking.run({auth:customer,data});
  const results=await Promise.all([submit(),submit()]);
  assert.deepEqual(results,[{id,status:'pending_quote'},{id,status:'pending_quote'}]);
  const move=db.doc('movingRequests/'+id);
  assert.equal((await move.get()).data().customerId,customer.uid);
  assert.equal((await move.collection('stops').get()).size,1);
  assert.equal((await move.collection('history').get()).size,1);
  assert.equal((await move.collection('quotes').doc('request').get()).data().status,'pending');
  await assert.rejects(actions.submitMovingBooking.run({auth:other,data}),{code:'permission-denied'});
  await assert.rejects(actions.updateMovingBooking.run({auth:customer,data:{id,status:'confirmed'}}),{code:'permission-denied'});
  await actions.updateMovingBooking.run({auth:dispatch,data:{id,status:'quoted',quoteCents:40000}});
  assert.equal((await move.collection('quotes').doc('request').get()).data().amountCents,40000);
  await actions.submitMovingBooking.run({auth:customer,data:{...data,revision:2,stops:[]}});
  assert.equal((await move.collection('stops').get()).size,0);
  await actions.requestMovingSupport.run({auth:customer,data:{id,supportId:randomUUID(),message:'Test question'}});
  assert.equal((await move.collection('support').get()).size,1);
  await actions.updateMovingBooking.run({auth:customer,data:{id,status:'cancelled'}});
  assert.equal((await move.get()).data().status,'cancelled');
  assert.deepEqual(await actions.updateMovingBooking.run({auth:customer,data:{id,status:'cancelled'}}),{status:'cancelled'});
  const item={id:'testing',name:'Test category',description:'Test details',icon:'box',active:true};
  await assert.rejects(actions.saveMovingCatalog.run({auth:dispatch,data:{section:'services',item}}),{code:'permission-denied'});
  await actions.saveMovingCatalog.run({auth:admin,data:{section:'services',item}});
  await actions.saveMovingCatalog.run({auth:admin,data:{section:'services',item:{...item,active:false}}});
  assert.match(await migrate(db,'down'),/has changed/);
  await assert.rejects(actions.submitMovingBooking.run({auth:customer,data:{...data,id:randomUUID(),serviceId:'testing'}}),{code:'failed-precondition'});
});
