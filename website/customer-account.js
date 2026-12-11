import {firebaseConfig} from './config.js';
import {movingApi} from './moving/api.js';
import {mountMyMoves} from './moving/dashboard.js';
import {canOpenCustomerData, useSessionAuth} from './customer-access.js';

const providers = 'https://www.gstatic.com/firebasejs/11.10.0/';
const labels = {
  name: ['Name', 100],
  address: ['Address', 250],
  favoriteLocations: ['Favourite locations', 1000],
  emergencyContact: ['Emergency contact', 250]
};
const states = {
  requested:'Requested', assigned:'Driver assigned', en_route:'Driver en route',
  in_progress:'In progress', completed:'Completed', cancelled:'Cancelled',
  pending:'Pending', accepted:'Accepted', preparing:'Preparing', ready:'Ready',
  delivered:'Delivered', rejected:'Declined'
};
const PAGE_SIZE = 15;
const shortDate = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Edmonton',dateStyle:'medium',timeStyle:'short'});

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function action(label, handler, kind='button') {
  const node = element('button',label,'btn outline-account');
  node.type = kind;
  if (handler) node.addEventListener('click',handler);
  return node;
}
function link(label,href) {
  const node = element('a',label,'btn blue');
  node.href = href;
  return node;
}
function accountReturn(next) {
  if (!next) return null;
  try {
    const target = new URL(next,location.origin);
    if (target.origin !== location.origin) return null;
    if (['/moving/book/','/moving/quote/'].includes(target.pathname)) {
      const allowed = new URLSearchParams();
      for (const key of ['draft','edit']) {
        const id=target.searchParams.get(key);
        if (id && /^[0-9a-f-]{36}$/.test(id)) allowed.set(key,id);
      }
      if (target.searchParams.get('resume')==='move') allowed.set('resume','move');
      return {href:target.pathname+(allowed.size?'?'+allowed:''),label:'Return to your moving request'};
    }
    if (target.pathname === '/pay/') return {href:target.pathname+target.search,label:'Continue to payment'};
    if (['/','/book/','/airport/','/medical/','/delivery/','/grocery/','/moving/'].includes(target.pathname)
        && target.searchParams.get('resume') === 'ride') {
      return {href:target.pathname+'?resume=ride#ride-planner',label:'Return to request review'};
    }
  } catch {}
  return null;
}

async function getServices(config) {
  const [appSdk, authSdk, store] = await Promise.all(
    ['app','auth','firestore'].map(key=>import(providers+'firebase-'+key+'.js'))
  );
  const app = appSdk.getApps()[0] || appSdk.initializeApp(config);
  const auth = authSdk.getAuth(app);
  await useSessionAuth(authSdk,auth);
  return {authSdk,auth,store,db:store.getFirestore(app)};
}

export async function mountCustomerAccount(main,{config=firebaseConfig, loadServices=getServices}={}) {
  const options = new URLSearchParams(location.search);
  const signup = options.get('mode') === 'signup';
  const title = signup?'Sign Up':'Sign In';
  const next = accountReturn(options.get('next'));
  const section = element('section',null,'section pale');
  const shell = element('div',null,'wrap customer-area');
  const heading = element('h1',title);
  const panel = element('div',null,'contact-form customer-entry');
  section.append(shell);
  shell.append(heading,panel);
  main.replaceChildren(section);
  document.title = title+' | ED’S Transport & Delivery';
  if (!config && options.get('view')==='moves') {
    panel.append(element('p','My Moves is available when online accounts are connected. For a request sent by email, contact ED’S.'),
      link('Contact ED’S Moving & Logistics','/moving/contact/'));
    return;
  }
  if (!config) {
    panel.append(element('p','Customer accounts are unavailable on this preview.'),link('Request a Ride','/book/'));
    return;
  }
  panel.textContent = 'Loading customer account…';
  let services;
  try {
    services = await loadServices(config);
  } catch {
    panel.replaceChildren(element('p','Customer accounts could not load. Refresh the page to try again.'));
    return;
  }
  const {authSdk,auth,store,db} = services;
  let revision = 0;
  let hidden = false;

  async function busy(control, status, work, failure) {
    if (control.disabled) return;
    control.disabled = true;
    status.textContent = '';
    try { await work(); }
    catch { status.textContent = failure; }
    finally { control.disabled = false; }
  }
  function liveStatus() {
    const status = element('p',null,'status');
    status.setAttribute('role','status');
    return status;
  }
  function field(label,key,maximum,type='text',value='') {
    const wrapper = element('label',label);
    const input = element(type==='textarea'?'textarea':'input');
    if (type!=='textarea') input.type = type;
    input.name = key;
    if (maximum) input.maxLength = maximum;
    input.value = typeof value==='string'?value:'';
    wrapper.append(input);
    return wrapper;
  }
  function signOut() {
    return action('Sign Out', async ()=>{
      ++revision;
      panel.replaceChildren(element('p','Signing out…'));
      try { await authSdk.signOut(auth); }
      catch {
        await showSession(auth.currentUser);
        (panel.querySelector('[role=status]')||panel).append(document.createTextNode(' Sign-out failed. Please try again.'));
      }
    });
  }
  function entry() {
    heading.textContent = title;
    panel.classList.add('customer-entry');
    const form = element('form');
    const email = field('Email','email',254,'email');
    const password = field('Password','password',128,'password');
    email.lastChild.required = password.lastChild.required = true;
    email.lastChild.autocomplete = 'email';
    password.lastChild.autocomplete = signup?'new-password':'current-password';
    if (signup) password.lastChild.minLength = 8;
    const status = liveStatus();
    const submit = action(title,null,'submit');
    submit.className = 'btn blue';
    const google = action('Continue with Google',()=>busy(submit,status,
      ()=>authSdk.signInWithPopup(auth,new authSdk.GoogleAuthProvider()),'Google sign-in couldn’t finish. Try again.'));
    const reset = action('Send password reset',()=>{
      if (!email.lastChild.reportValidity()) return;
      busy(submit,status,async ()=>{
        try { await authSdk.sendPasswordResetEmail(auth,email.lastChild.value.trim()); } catch {}
        status.textContent='If that address has an account, a reset link will be sent.';
      },'Try again in a moment.');
    });
    form.append(email,password,submit,google);
    if (!signup) form.append(reset);
    form.append(status);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      busy(submit,status,async ()=>{
        const address=email.lastChild.value.trim(), secret=password.lastChild.value;
        if (signup) {
          const {user} = await authSdk.createUserWithEmailAndPassword(auth,address,secret);
          await authSdk.sendEmailVerification(user);
        } else {
          await authSdk.signInWithEmailAndPassword(auth,address,secret);
        }
      },signup?'Couldn’t create your account. If you already have one, try signing in.':'Couldn’t sign in. Check your email and password.');
    });
    const alternate = new URL('/account/',location.origin);
    if (!signup) alternate.searchParams.set('mode','signup');
    if (options.get('view')==='moves') alternate.searchParams.set('view','moves');
    if (next) alternate.searchParams.set('next',next.href);
    const change = element('p',signup?'Already have an account? ':'New to ED’S? ','account-switch');
    const toggle = element('a',signup?'Sign In':'Sign Up');
    toggle.href = alternate.pathname+alternate.search;
    change.append(toggle);
    panel.replaceChildren(form,change);
  }

  function verification(user) {
    heading.textContent = 'Verify your email';
    panel.classList.add('customer-entry');
    const status = liveStatus();
    const check = action('I’ve verified my email',()=>busy(check,status,async ()=>{
      await user.reload();
      await user.getIdToken(true);
      await showSession(auth.currentUser);
    },'Couldn’t check verification. Try again.'));
    const resend = action('Resend verification email',()=>busy(resend,status,async ()=>{
      await authSdk.sendEmailVerification(user);
      status.textContent = 'Verification email sent.';
    },'Couldn’t send another email yet. Try again shortly.'));
    panel.replaceChildren(element('p','Open the verification link in your inbox, then return here.'),check,resend,signOut(),status);
  }

  function account(user,isCurrent) {
    heading.textContent = 'My Account';
    panel.classList.remove('customer-entry');
    const status = liveStatus();
    const toolbar = element('div',null,'customer-actions');
    toolbar.append(link('Request a Ride','/book/'));
    if (next) toolbar.append(link(next.label,next.href));
    toolbar.append(signOut());
    const content = element('div',null,'customer-content');
    const navigation = element('div',null,'customer-actions customer-tabs');
    const views = [['My profile',showProfile],['Ride history',()=>showHistory('trips','Ride history','No rides or deliveries yet.')],['Orders',()=>showHistory('marketOrders','Orders','No orders yet.')],['My Moves',async visit=>{const api=await movingApi();if(isCurrent()&&visit===opened)await mountMyMoves(content,api,user,()=>isCurrent()&&visit===opened);}]];
    let view = 0;
    let opened = 0;
    for (const [index,[name]] of views.entries()) {
      const button = action(name,()=>open(index));
      button.setAttribute('aria-pressed',String(index===view));
      navigation.append(button);
    }
    panel.replaceChildren(toolbar,navigation,content,status);
    open(options.get('view')==='moves'?views.length-1:0);

    function open(index) {
      view = index;
      const visit = ++opened;
      for (const [i,button] of [...navigation.children].entries()) button.setAttribute('aria-pressed',String(i===index));
      status.textContent = '';
      content.replaceChildren(element('p','Loading…'));
      views[index][1](visit).catch(()=>{
        if (isCurrent() && visit===opened) content.replaceChildren(element('p','Couldn’t load this information. Select the tab to try again.'));
      });
    }
    async function showProfile(visit) {
      const ref = store.doc(db,'customers',user.uid);
      const snapshot = await store.getDocFromServer(ref);
      if (!isCurrent() || visit!==opened) return;
      const data = snapshot.data() || {};
      const form = element('form');
      form.append(element('h2','My profile'));
      for (const [key,[label,maximum]] of Object.entries(labels)) {
        form.append(field(label,key,maximum,key==='favoriteLocations'?'textarea':'text',data[key]));
      }
      const save = action('Save profile',null,'submit');
      save.className = 'btn blue';
      form.append(save);
      form.addEventListener('submit',event=>{
        event.preventDefault();
        if (!isCurrent()) return;
        busy(save,status,async ()=>{
          const values = new FormData(form);
          await store.setDoc(ref,Object.fromEntries(Object.keys(labels).map(key=>[key,String(values.get(key)||'').trim()])));
          if (isCurrent() && visit===opened) status.textContent = 'Profile saved.';
        },'Couldn’t save your profile. Try again.');
      });
      content.replaceChildren(form);
    }
    async function showHistory(kind,title,emptyMessage) {
      const visit = opened;
      const isTrip = kind==='trips';
      const list = element('ul',null,'customer-records');
      const more = action('Load more',()=>loadMore().catch(()=>{if(isCurrent() && opened===visit) status.textContent='Couldn’t load more. Try again.';}));
      more.hidden = true;
      let cursor;
      async function loadMore() {
        if (more.disabled || !isCurrent() || visit!==opened) return;
        more.disabled = true;
        try {
          const query = store.query(store.collection(db,kind),store.where('customerId','==',user.uid),store.orderBy('createdAt','desc'),
            ...(cursor?[store.startAfter(cursor)]:[]),store.limit(PAGE_SIZE));
          const result = await store.getDocsFromServer(query);
          if (!isCurrent() || visit!==opened) return;
          if (result.empty && !cursor) list.append(element('li',emptyMessage));
          for (const record of result.docs) {
            const data = record.data();
            const item = element('li');
            const time = data.createdAt?.toDate?.();
            item.append(element('h3',isTrip?data.service||'Ride or delivery':data.storeName||'Marketplace order'),
              element('p',[states[data.status]||'Status unavailable',time && Number.isFinite(time.valueOf())?shortDate.format(time):''].filter(Boolean).join(' · ')));
            if (isTrip) item.append(element('p',[data.pickup,data.destination].filter(x=>typeof x==='string').join(' to ')));
            if (!['cancelled','rejected'].includes(data.status)) {
              const orderId = isTrip?data.marketOrderId:record.id;
              item.append(link('View payment','/pay/?'+new URLSearchParams({kind:orderId?'order':'trip',ref:orderId||record.id})));
            }
            list.append(item);
          }
          cursor = result.docs.at(-1)||cursor;
          more.hidden = result.size<PAGE_SIZE;
        } finally { more.disabled = false; }
      }
      content.replaceChildren(element('h2',title),list,more);
      await loadMore();
    }
  }

  async function showSession(user) {
    if (hidden) return;
    const current = ++revision;
    if (!user) { entry(); return; }
    panel.replaceChildren(element('p','Checking access…'));
    const same = ()=>!hidden && current===revision && auth.currentUser?.uid===user.uid;
    try {
      const allowed = await canOpenCustomerData(authSdk,user);
      if (!same()) return;
      if (allowed) account(user,same);
      else verification(user);
    } catch {
      if (same()) panel.replaceChildren(element('p','Couldn’t check your access. Refresh the page to try again.'),signOut());
    }
  }
  authSdk.onIdTokenChanged(auth,showSession);
  window.addEventListener('pagehide',()=>{
    hidden = true;
    ++revision;
    panel.replaceChildren();
  });
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
}
