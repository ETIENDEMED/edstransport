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
      setDoc(doc(db,'marketOrders/first'),{customerId:'customer-a',storeId:'merchant-a',createdAt:Timestamp.now()}),
      setDoc(doc(db,'payments/trip_one'),{customerId:'customer-a',totalCents:1900})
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
