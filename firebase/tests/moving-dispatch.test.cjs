const assert = require('node:assert/strict');
const {after,test} = require('node:test');
const {randomUUID} = require('node:crypto');
const {createRequire} = require('node:module');
const useFunctions = createRequire(require.resolve('../functions/package.json'));
const {initializeApp,deleteApp} = useFunctions('firebase-admin/app');
const {getFirestore} = useFunctions('firebase-admin/firestore');
const {movingDispatch} = require('../functions/moving-dispatch');
const {movingLogistics} = require('../functions/moving-logistics');

let app;
after(async()=>{if(app) await deleteApp(app);});

test('approved crew and fleet can be assigned, reassigned and released without double booking', async()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^(127\.0\.0\.1|localhost):\d+$/);
  const projectId=process.env.GCLOUD_PROJECT||'demo-eds';
  assert.match(projectId,/^demo-/);
  app=initializeApp({projectId},'moving-dispatch-test');
  const db=getFirestore(app);
  const dispatch=movingDispatch(db,'northamerica-northeast1');
  const logistics=movingLogistics(db,'northamerica-northeast1');
  const admin={uid:'crew-admin',token:{driverAdmin:true}};
  const dispatcher={uid:'crew-dispatcher',token:{dispatcher:true}};
  const mover=uid=>({uid,token:{}});
  const customer={uid:'crew-customer',token:{email_verified:true}};
  const name=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Edmonton',dateStyle:'short'});
  const booking={
    status:'confirmed',customerId:customer.uid,serviceName:'Residential moving',movingDay:name.format(new Date()),
    preferredTime:'Morning',pickup:'1 Test Road, Red Deer',destination:'2 Test Road, Penhold',
    pickupDetails:'Sofa and boxes',contact:'customer@example.test'
  };
  const a=randomUUID();
  const b=randomUUID();
  const future=randomUUID();
  const move=id=>db.doc('movingRequests/'+id);
  const job=(uid,id)=>db.doc('drivers/'+uid+'/movingJobs/'+id);
  await Promise.all([
    move(a).set(booking),move(b).set({...booking,preferredTime:'Afternoon'}),
    move(future).set({...booking,movingDay:'2085-07-22'}),
    move(a).collection('stops').doc('0').set({address:'3 Sample Road, Springbrook',position:0}),
    move(b).collection('stops').doc('0').set({address:'3 Sample Road, Springbrook',position:0}),
    db.doc('drivers/crew-one').set({name:'Crew One',active:true}),
    db.doc('drivers/crew-two').set({name:'Crew Two',active:true}),
    db.doc('drivers/crew-three').set({name:'Crew Three',active:false})
  ]);
  const vehicle={id:'test-truck',kind:'vehicle',label:'Test truck',status:'available'};
  const equipment={id:'test-dolly',kind:'equipment',label:'Test dolly',status:'available'};
  const save=(auth,data)=>dispatch.saveMovingAsset.run({auth,data});
  await assert.rejects(save(dispatcher,vehicle),{code:'permission-denied'});
  await save(admin,vehicle);
  await save(admin,equipment);
  const assign=(id,overrides={},auth=dispatcher)=>dispatch.assignMovingCrew.run({
    auth,data:{id,moverIds:['crew-one'],vehicleId:vehicle.id,equipmentIds:[equipment.id],expectedVersion:0,...overrides}
  });
  await assert.rejects(assign(a,{},customer),{code:'permission-denied'});
  await assert.rejects(assign(a,{moverIds:['crew-three']}),{code:'failed-precondition'});
  await assert.rejects(assign(a,{vehicleId:equipment.id,equipmentIds:[]}),{code:'failed-precondition'});
  const outcomes=await Promise.allSettled([assign(a),assign(b)]);
  assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(outcomes.find(result=>result.status==='rejected').reason.code,'already-exists');
  const first=outcomes[0].status==='fulfilled'?a:b;
  const later=first===a?b:a;
  assert.deepEqual(await assign(first),{version:1});
  assert.equal((await job('crew-one',first).get()).get('stops')[0].address,'3 Sample Road, Springbrook');
  assert.equal((await job('crew-one',first).get()).get('contact'),undefined);
  await assert.rejects(save(admin,{...vehicle,status:'maintenance'}),{code:'failed-precondition'});
  await assert.rejects(assign(later,{moverIds:['crew-two'],equipmentIds:[]}),{code:'already-exists'});
  await assert.rejects(assign(later,{moverIds:['crew-two'],vehicleId:''}),{code:'already-exists'});
  await assert.rejects(assign(later,{vehicleId:'',equipmentIds:[]}),{code:'already-exists'});
  await assert.rejects(assign(first,{moverIds:['crew-two']}),{code:'failed-precondition'});
  assert.deepEqual(await assign(first,{moverIds:['crew-two'],expectedVersion:1}),{version:2});
  assert.equal((await job('crew-one',first).get()).exists,false);

  const update=(id,status,auth)=>logistics.updateMovingBooking.run({auth,data:{id,status}});
  await assert.rejects(update(first,'in_progress',mover('crew-one')),{code:'permission-denied'});
  await assert.rejects(update(first,'in_progress',customer),{code:'permission-denied'});
  const crewTwo=db.doc('drivers/crew-two');
  await crewTwo.update({busy:true,currentTripId:'test-ride'});
  await assert.rejects(update(first,'in_progress',mover('crew-two')),{code:'failed-precondition'});
  await crewTwo.set({active:true,busy:false});
  assert.deepEqual(await update(first,'in_progress',mover('crew-two')),{status:'in_progress'});
  assert.equal((await crewTwo.get()).get('busy'),true);
  assert.equal((await db.doc('movingFleet/'+vehicle.id).get()).get('activeMoveId'),first);
  await assert.rejects(assign(first,{expectedVersion:2}),{code:'failed-precondition'});
  assert.deepEqual(await update(first,'completed',mover('crew-two')),{status:'completed'});
  assert.deepEqual(await update(first,'completed',mover('crew-two')),{status:'completed'});
  assert.equal((await crewTwo.get()).get('busy'),false);
  assert.equal((await db.doc('movingFleet/'+vehicle.id).get()).get('activeMoveId'),undefined);
  assert.equal((await job('crew-two',first).get()).get('pickup'),undefined);
  assert.equal((await job('crew-two',first).get()).get('status'),'completed');
  assert.equal((await move(first).collection('history').where('actor','==','mover').get()).size,2);

  await assign(later);
  await update(later,'cancelled',dispatcher);
  assert.equal((await job('crew-one',later).get()).get('status'),'cancelled');
  await save(admin,{...vehicle,status:'maintenance'});
  assert.equal((await db.doc('movingFleet/'+vehicle.id).get()).get('reservedCount'),0);
  await assert.rejects(assign(future),{code:'failed-precondition'});
  await assign(future,{vehicleId:''});
  await assert.rejects(update(future,'in_progress',mover('crew-one')),{code:'failed-precondition'});
  await db.doc('drivers/crew-one').update({active:false});
  await assert.rejects(update(future,'in_progress',mover('crew-one')),{code:'permission-denied'});
});
