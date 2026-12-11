const {readFileSync}=require('node:fs');
const path=require('node:path');
const {test,before,after}=require('node:test');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {getDoc,getDocs,setDoc,doc,query,collection,where,orderBy,limit,serverTimestamp,Timestamp}=require('firebase/firestore');

let env;
const user=(uid,claims={email_verified:true})=>env.authenticatedContext(uid,claims).firestore();
const profile={name:'Sample customer',address:'Sample address',favoriteLocations:'Sample stop',emergencyContact:''};
const trip={customerId:'customer-a',category:'ride',service:'Local ride',pickup:'Sample pickup',destination:'Sample destination',status:'requested'};
before(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Run under the Firestore emulator.');
  env=await initializeTestEnvironment({
    projectId:process.env.GCLOUD_PROJECT||'demo-eds',
    firestore:{rules:readFileSync(path.join(__dirname,'../firestore.rules'),'utf8')}
  });
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await Promise.all([
      setDoc(doc(db,'customers/customer-a'),profile),
      setDoc(doc(db,'trips/one'),{...trip,createdAt:Timestamp.now()}),
      setDoc(doc(db,'movingRequests/first'),{customerId:'customer-a',createdAt:Timestamp.now()}),
      setDoc(doc(db,'movingRequests/first/stops/0'),{address:'Private stop',position:0}),
      setDoc(doc(db,'marketOrders/first'),{customerId:'customer-a',storeId:'merchant-a',createdAt:Timestamp.now()}),
      setDoc(doc(db,'payments/trip_one'),{customerId:'customer-a',totalCents:1900}),
      setDoc(doc(db,'drivers/mover-a'),{active:true}),
      setDoc(doc(db,'drivers/mover-b'),{active:true}),
      setDoc(doc(db,'drivers/mover-disabled'),{active:false}),
      setDoc(doc(db,'drivers/mover-a/movingJobs/first'),{status:'confirmed',movingDay:'2085-07-20',pickup:'Private pickup'}),
      setDoc(doc(db,'drivers/mover-disabled/movingJobs/first'),{status:'confirmed'}),
      setDoc(doc(db,'movingFleet/truck'),{kind:'vehicle',status:'available'}),
      setDoc(doc(db,'movingAssignments/first'),{moverIds:['mover-a']}),
      setDoc(doc(db,'movingCapacity/2085-07-20'),{capacity:1,reserved:0}),
      setDoc(doc(db,'movingRates/local'),{active:true,baseBySize:{'Single item':12000}}),
      setDoc(doc(db,'movingRequests/first/agreements/accepted'),{customerId:'customer-a',version:'private-test'}),
      setDoc(doc(db,'movingResourceDays/2085-07-20__asset__truck'),{moveId:'first'})
    ]);
  });
});

test('moving requests are private to their owner and dispatch',async()=>{
  const owner=user('customer-a');
  const other=user('customer-b');
  const dispatcher=user('staff',{dispatcher:true});
  await assertSucceeds(getDoc(doc(owner,'movingRequests/first')));
  await assertSucceeds(getDocs(query(collection(owner,'movingRequests'),where('customerId','==','customer-a'),orderBy('createdAt','desc'),limit(15))));
  await assertSucceeds(getDocs(query(collection(dispatcher,'movingRequests'),orderBy('createdAt','desc'),limit(25))));
  await assertFails(getDoc(doc(other,'movingRequests/first')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'movingRequests/first')));
  await assertFails(setDoc(doc(owner,'movingRequests/first'),{customerId:'customer-a',status:'confirmed'}));
  await assertSucceeds(getDoc(doc(owner,'movingRequests/first/stops/0')));
  await assertFails(getDoc(doc(other,'movingRequests/first/stops/0')));
  await assertFails(setDoc(doc(other,'movingRequests/first/documents/file'),{name:'Sample',createdAt:serverTimestamp()}));
  const draft='customers/customer-a/movingDrafts/0e07da37-f4ce-475f-88c2-935ab8925644';
  await assertSucceeds(setDoc(doc(owner,draft),{form:{kind:'booking'},step:0,updatedAt:serverTimestamp()}));
  await assertFails(getDoc(doc(other,draft)));
  await assertFails(setDoc(doc(other,draft),{form:{kind:'booking'},step:0,updatedAt:serverTimestamp()}));
});
after(async()=>{await env?.cleanup();});
test('verified customers can view and edit only their own profile',async()=>{
  const owner=user('customer-a');
  await assertSucceeds(getDoc(doc(owner,'customers/customer-a')));
  await assertSucceeds(setDoc(doc(owner,'customers/customer-a'),{...profile,name:'Updated name'}));
  await assertFails(setDoc(doc(owner,'customers/customer-a'),{...profile,admin:true}));
  const other=user('customer-b');
  await assertFails(getDoc(doc(other,'customers/customer-a')));
  await assertFails(setDoc(doc(other,'customers/customer-a'),profile));
  await assertFails(getDoc(doc(user('customer-a',{email_verified:false}),'customers/customer-a')));
});
test('private activity is scoped to a verified customer and bounded',async()=>{
  const owner=user('customer-a');
  await assertSucceeds(getDocs(query(collection(owner,'trips'),where('customerId','==','customer-a'),orderBy('createdAt','desc'),limit(15))));
  await assertSucceeds(getDocs(query(collection(owner,'marketOrders'),where('customerId','==','customer-a'),orderBy('createdAt','desc'),limit(15))));
  await assertFails(getDocs(query(collection(owner,'trips'),limit(15))));
  await assertFails(getDocs(query(collection(owner,'trips'),where('customerId','==','customer-a'))));
  const other=user('customer-b');
  await assertFails(getDoc(doc(other,'trips/one')));
  await assertFails(getDoc(doc(other,'marketOrders/first')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'trips/one')));
  await assertFails(getDoc(doc(owner,'payments/trip_one')));
});
test('booking requires a verified sign-in or an existing trusted provider',async()=>{
  const pending=user('customer-a',{email_verified:false,firebase:{sign_in_provider:'password'}});
  await assertFails(setDoc(doc(pending,'trips/unverified'),{...trip,createdAt:serverTimestamp()}));
  const phone=user('customer-a',{firebase:{sign_in_provider:'phone'}});
  await assertSucceeds(setDoc(doc(phone,'trips/phone-booking'),{...trip,createdAt:serverTimestamp()}));
  await assertSucceeds(getDoc(doc(phone,'customers/customer-a')));
  await assertSucceeds(getDoc(doc(user('merchant-a'),'marketOrders/first')));
});


test('moving job details are limited to the assigned active mover and dispatch controls are read-only to clients',async()=>{
  const mover=user('mover-a');
  const dispatcher=user('staff',{dispatcher:true});
  const job='drivers/mover-a/movingJobs/first';
  await assertSucceeds(getDoc(doc(mover,job)));
  await assertSucceeds(getDocs(query(collection(mover,'drivers/mover-a/movingJobs'),
    where('status','in',['confirmed','in_progress']),orderBy('movingDay'),limit(25))));
  await assertFails(getDocs(collection(mover,'drivers/mover-a/movingJobs')));
  await assertFails(getDoc(doc(user('mover-b'),job)));
  await assertFails(getDoc(doc(user('mover-disabled'),'drivers/mover-disabled/movingJobs/first')));
  await assertFails(getDoc(doc(mover,'movingRequests/first')));
  await assertFails(setDoc(doc(mover,job),{status:'completed'}));
  await assertSucceeds(getDoc(doc(dispatcher,'movingFleet/truck')));
  await assertSucceeds(getDoc(doc(dispatcher,'movingAssignments/first')));
  await assertFails(getDoc(doc(dispatcher,'movingResourceDays/2085-07-20__asset__truck')));
  await assertFails(setDoc(doc(dispatcher,'movingFleet/truck'),{status:'inactive'}));
  await assertFails(getDoc(doc(user('customer-a'),'movingAssignments/first')));
  await assertFails(getDoc(doc(mover,'movingFleet/truck')));
});


test('moving configuration and accepted agreement records cannot be written by web clients',async()=>{
  const owner=user('customer-a');
  const configAdmin=user('config-admin',{driverAdmin:true});
  const dispatcher=user('staff',{dispatcher:true});
  for(const path of ['movingCapacity/2085-07-20','movingRates/local','movingSettings/agreement']){
    await assertFails(getDoc(doc(owner,path)));
    await assertFails(getDoc(doc(dispatcher,path)));
    await assertSucceeds(getDoc(doc(configAdmin,path)));
    await assertFails(setDoc(doc(configAdmin,path),{unauthorized:true}));
  }
  const agreement='movingRequests/first/agreements/accepted';
  await assertFails(getDoc(doc(owner,agreement)));
  await assertFails(getDoc(doc(dispatcher,agreement)));
  await assertFails(setDoc(doc(owner,agreement),{customerId:'customer-a',version:'client-override'}));
});


test('only the backend can verify Alberta ride coverage or write route prices',async()=>{
  const owner=user('customer-a');
  const finance=user('finance',{paymentAdmin:true});
  const example=doc(owner,'trips/alberta-untrusted');
  await assertFails(setDoc(example,{...trip,createdAt:serverTimestamp(),
    rideCoverage:{province:'AB',pickupPostal:'T2P1V1',destinationPostal:'T4B1A1'}}));
  const policy='rideRoutePricing/airdrie__calgary';
  await assertFails(getDoc(doc(owner,policy)));
  await assertSucceeds(getDoc(doc(finance,policy)));
  await assertFails(setDoc(doc(finance,policy),{minimumFareCents:1}));
});
