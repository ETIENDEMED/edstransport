const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {test}=require('node:test');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {setDoc,doc}=require('firebase/firestore');
const {ref,uploadBytes,getBytes}=require('firebase/storage');

test('moving files can be uploaded by dispatch and downloaded only by authorized accounts',async()=>{
  const projectId=process.env.GCLOUD_PROJECT||'demo-eds';
  if(!projectId.startsWith('demo-')||!process.env.FIRESTORE_EMULATOR_HOST||!process.env.FIREBASE_STORAGE_EMULATOR_HOST){
    throw Error('Start the Firestore and Storage emulators with a demo project.');
  }
  const env=await initializeTestEnvironment({
    projectId,
    firestore:{rules:readFileSync(resolve(__dirname,'../firestore.rules'),'utf8')},
    storage:{rules:readFileSync(resolve(__dirname,'../storage.rules'),'utf8')}
  });
  try{
    const id='c21fa6a1-4b77-4b9e-89e5-8869791b321b';
    const file='43811e14-ee70-45b2-973b-71e2e0da5951';
    await env.withSecurityRulesDisabled(async context=>{
      await setDoc(doc(context.firestore(),'movingRequests',id),{customerId:'moving-owner'});
    });
    const bucket='gs://'+projectId+'.appspot.com';
    const path='moving-documents/'+id+'/'+file;
    const staff=env.authenticatedContext('staff',{dispatcher:true}).storage(bucket);
    const owner=env.authenticatedContext('moving-owner',{email_verified:true}).storage(bucket);
    const other=env.authenticatedContext('other',{email_verified:true}).storage(bucket);
    const guest=env.unauthenticatedContext().storage(bucket);
    const bytes=new TextEncoder().encode('%PDF-');
    const meta={contentType:'application/pdf'};
    await assertFails(uploadBytes(ref(owner,path),bytes,meta));
    await assertSucceeds(uploadBytes(ref(staff,path),bytes,meta));
    await assertSucceeds(getBytes(ref(owner,path)));
    await assertFails(getBytes(ref(other,path)));
    await assertFails(getBytes(ref(guest,path)));
  }finally{
    await env.cleanup();
  }
});
