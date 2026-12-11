import {firebaseConfig} from '../config.js';
import {useSessionAuth,canOpenCustomerData} from '../customer-access.js';

const sdk='https://www.gstatic.com/firebasejs/11.10.0/';
let connection;

export function movingApi(){
  if(!firebaseConfig) return Promise.resolve(null);
  connection ??= Promise.all(['app','auth','firestore','functions'].map(module=>import(sdk+'firebase-'+module+'.js'))).then(async ([a,authSdk,db,fn])=>{
    const app=a.getApps()[0]||a.initializeApp(firebaseConfig);
    const auth=authSdk.getAuth(app);
    await useSessionAuth(authSdk,auth);
    const store=db.getFirestore(app);
    const calls=fn.getFunctions(app,'northamerica-northeast1');
    return {
      db,store,auth,
      user:async()=>{
        const current=auth.currentUser;
        return await canOpenCustomerData(authSdk,current) && auth.currentUser?.uid===current.uid ? current:null;
      },
      call:async(name,params)=>(await fn.httpsCallable(calls,name)(params)).data,
      download:async(path)=>{
        const storage=await import(sdk+'firebase-storage.js');
        return storage.getBlob(storage.ref(storage.getStorage(app),path),10485760);
      },
      upload:async(path,file)=>{
        const storage=await import(sdk+'firebase-storage.js');
        return storage.uploadBytes(storage.ref(storage.getStorage(app),path),file,{contentType:file.type});
      }
    };
  }).catch(error=>{connection=undefined;throw error;});
  return connection;
}

export async function loadCatalog(api){
  if(api){
    try{
      const data=(await api.db.getDoc(api.db.doc(api.store,'movingSettings/catalog'))).data();
      if(data) return data;
    }catch{}
  }
  const response=await fetch('/moving/catalog.json');
  if(!response.ok) throw Error('The moving services list could not load.');
  return response.json();
}

export const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export const cardLink=(href,label,secondary=false)=>`<a class="btn ${secondary?'moving-secondary':'blue'}" href="${href}">${label}</a>`;
export const contactLinks='<a href="tel:+15879885081">(587) 988-5081</a> · <a href="mailto:edwinanu@yahoo.ca">edwinanu@yahoo.ca</a>';
export const movingDayNow=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Edmonton',dateStyle:'short'}).format(new Date());
export const validId=id=>typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id);

export const propertySizes=['Single item','Studio apartment','One-bedroom property','Two-bedroom property',
  'Three-bedroom property','Four-bedroom property','Five-bedroom or larger property','Commercial property','Custom move'];
