import {firebaseConfig} from './config.js';
import {canOpenCustomerData,useSessionAuth} from './customer-access.js';
const admin=location.pathname.startsWith('/payments-admin');
const preview=!firebaseConfig;
const root=document.getElementById('finance');
const params=new URLSearchParams(location.search);
const groupNames={transportation:'Transportation',food:'Food delivery',grocery:'Grocery delivery',parcel:'Parcel delivery'};
const fareZones={'springbrook':'Springbrook','penhold':'Penhold','gasoline-alley':'Gasoline Alley',
  'red-deer-north':'North Red Deer','red-deer-south':'South Red Deer','innisfail':'Innisfail',
  'blackfalds':'Blackfalds','lacombe':'Lacombe','yyc':'Calgary International Airport','yeg':'Edmonton International Airport','other':'Other verified area'};
function zoneOptions(){
 const mapped=Object.values(state.fareConfig?.postalZones||{});
 return {...Object.fromEntries(mapped.map(zone=>[zone,zone.replaceAll('-',' ')])),...fareZones};
}
const zoneSelect=(label,name,value,blank='Use saved postal-code zone')=>`<label>${label}<select name="${name}"><option value="">${blank}</option>${Object.entries(zoneOptions()).map(([key,text])=>`<option value="${e(key)}" ${value===key?'selected':''}>${e(text)}</option>`).join('')}</select></label>`;
const metricNames={gross:'Gross collected',commissions:'Commissions',taxes:'Taxes',tips:'Tips',driver:'Driver payouts paid',merchant:'Merchant payouts paid'};
const methodNames={
 stripe:['Credit cards & digital wallets','Visa, Mastercard, Apple Pay and Google Pay on eligible devices'],
 paypal:['PayPal','Continue to PayPal to approve your CAD payment'],
 etransfer:['Interac e-Transfer','Send using the instructions provided by ED’S'],
 invoice:['Business account billing','ED’S confirms billing eligibility and reconciles the invoice'],
 cash:['Cash','Pay in cash for your ride or delivery'],
 interac:['Interac Debit','Pay using an enabled in-person terminal'],
 samsung:['Samsung Pay','Tap at an enabled, compatible in-person terminal']
};
const fmt=new Intl.NumberFormat('en-CA',{style:'currency',currency:'CAD'});
const dollars=value=>fmt.format((value||0)/100);
const decimal=value=>((value||0)/100).toFixed(2);
const e=value=>String(value??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const btn=(label,attr='',kind='blue')=>`<button class="btn ${kind}" ${attr}>${label}</button>`;
const field=(label,name,value='',attr='')=>`<label>${label}<input name="${name}" value="${e(value)}" ${attr}></label>`;
const check=(label,name,value=false)=>`<label><input type="checkbox" name="${name}" ${value?'checked':''}> ${label}</label>`;
const panel=(title,body)=>`<section class="ops-panel"><h2>${title}</h2>${body}</section>`;
const tag=value=>`<span class="tag">${e(value)}</span>`;
const messages={quoted:'Ready for payment',checkout:'Checkout started',awaiting_collection:'Awaiting confirmation',paid:'Paid',refunding:'Refund pending',refunded:'Refunded',available:'Available for payout',processing:'Processing',payout_failed:'Reconciliation required',void:'Void'};
const basePay={fare:{routeBaseCents:3000,redDeerPickupCents:200,regionalSurchargeCents:0},id:'trip_ED-1048',kind:'trip',ref:'ED-1048',group:'transportation',status:'quoted',fulfillment:'ride',baseCents:3200,taxCents:160,tipCents:0,totalCents:3360,methods:Object.keys(methodNames),
 paymentNotes:{etransfer:'Sample e-Transfer instructions. No funds will be moved.',cash:'Pay your driver in cash. This is a sample booking.'}};
const state={ready:preview,owner:false,user:null,locked:false,kind:['order','moving'].includes(params.get('kind'))?params.get('kind'):'trip',ref:params.get('ref')||'',payment:null,agreement:null,settings:null,records:[],allocations:[],totals:{},tab:'overview',notice:'',bad:false};
let api,stops=[];
const label=admin?'Payments Admin':'Pay ED’S';
function heading(){
 return `<header class="finance-head"><a href="/" aria-label="ED’s home"><img src="/eds-logo.webp" alt="ED’S Transport &amp; Delivery"></a><nav aria-label="Payments navigation">
  <a href="${admin?'/admin/':'/book/'}">${admin?'Dispatch':'Request a Ride'}</a>
  ${admin?'<a href="/pay/">Customer Checkout</a>':'<a href="/marketplace/">Marketplace</a>'}
  ${state.user?btn('Sign Out','data-action="logout"','outline'):''}</nav></header>`;
}
function summary(p){
 return `<div class="finance-summary">${[...(p.fare?[
   ['Route base fare',p.fare.routeBaseCents],
   ...(p.fare.redDeerPickupCents?[['Red Deer pickup fee',p.fare.redDeerPickupCents]]:[]),
   ...(p.fare.regionalSurchargeCents?[['Regional ride surcharge',p.fare.regionalSurchargeCents]]:[])
 ]:[[p.kind==='moving'?'Moving subtotal':'Fare or order',p.baseCents]]),[p.kind==='trip'&&p.taxCents===Math.round(p.baseCents/20)?'GST (5%)':'Tax',p.taxCents],...(p.kind==='moving'?[]:[['Tip',p.tipCents]]),['Total CAD',p.totalCents]].map(([name,value])=>`<div class="finance-row"><span>${name}</span><span>${dollars(value)}</span></div>`).join('')}</div>`;
}
function checkout(){
 const p=state.payment;
 const intro=`<div class="finance-intro"><div class="eyebrow">ED’S Transport &amp; Delivery</div><h1>Pay for your booking</h1><p>Enter a ride, move or order reference to view the amount and choose how to pay.</p></div>`;
 const find=panel('Find your payment',`<form class="ops-form ops-stack" data-form="find"><label>Reference type<select name="kind"><option value="trip" ${state.kind==='trip'?'selected':''}>Ride or delivery booking</option><option value="order" ${state.kind==='order'?'selected':''}>Marketplace order</option><option value="moving" ${state.kind==='moving'?'selected':''}>Moving booking</option></select></label>
   ${field('Booking or order reference','ref',state.ref,'maxlength="128" required')}${btn('Find payment','type="submit"')}</form>`);
 if(preview&&state.kind==='moving') return intro+find+panel('Moving checkout','<p>Contact ED’S for payment instructions for your confirmed move.</p>');
 const terms=state.kind==='moving'?state.agreement:null;
 if(terms&&!terms.accepted) return intro+find+panel(e(terms.title),`
   <p>Review the terms for your confirmed moving booking and total of ${dollars(terms.totalCents)} CAD.</p>
   <div class="finance-terms">${e(terms.body)}</div>
   <form class="ops-form ops-stack" data-form="accept-move">
     <label><input type="checkbox" name="accepted" required> I accept this moving agreement and confirmed price.</label>
     ${btn('Accept and continue to payment','type="submit"')}
   </form>`);
 if(!p) return intro+find;
 const choices=p.status==='quoted'?panel('Payment method', p.methods.length?`<form class="ops-form ops-stack" data-form="start">
   <div class="finance-methods">${p.methods.map((key,index)=>`<label class="finance-method"><input name="method" type="radio" value="${e(key)}" ${index===0?'checked':''}><span><b>${e(key==='cash'&&(p.fulfillment==='ride')?'Cash Ride Payment':key==='cash'?(p.kind==='moving'?'Cash moving payment':'Cash on Delivery'):methodNames[key][0])}</b><small>${e(methodNames[key][1])}</small></span></label>`).join('')}</div>
   ${p.kind==='moving'?'':field('Optional tip (CAD)','tip','0.00','inputmode="decimal" required')}${btn(preview?'Simulate payment':'Continue to payment','type="submit"','engage')}</form>`:'<p class="muted">No payment methods are available. Contact ED’S.</p>'):'';
 const next=p.status==='checkout'?btn('Resume checkout','data-action="resume"','engage')+btn('Refresh status','data-action="refresh"','outline'):
   p.status==='awaiting_collection'?'<p>'+e(p.paymentNotes?.[p.method]||'ED’S will confirm the payment after verifying receipt.')+'</p>'+(p.invoice?'<p>Invoice '+e(p.invoice.number)+' · Due '+e(p.invoice.dueDate)+'</p>':'')+btn('Refresh status','data-action="refresh"','outline'):'';
 return intro+`<div class="finance-columns">${find}${panel('Amount due',`<p class="finance-reference">${e(p.ref)} · ${tag(messages[p.status]||p.status)}</p>${summary(p)}<div class="actions">${next}</div>`)}</div>${choices}${terms?.accepted?`<details class="ops-panel"><summary>Accepted moving agreement</summary>
   <p><strong>${e(terms.title)}</strong></p><div class="finance-terms">${e(terms.body)}</div></details>`:''}`;
}
function verificationRequired(){
 const next='/account/?next='+encodeURIComponent('/pay/'+location.search);
 return panel('Verify your account',`<p>Verify your email to see and pay your balance.</p><a class="btn blue" href="${e(next)}">Open My Account</a>`);
}
function signIn(){
 const link='/account/?next='+encodeURIComponent('/pay/'+location.search);
 return `<div class="finance-intro"><div class="eyebrow">ED’S</div><h1>${label}</h1><p>Sign in to view payment information.</p></div>${admin?panel('Staff sign-in',`<form data-form="signin" class="ops-form ops-stack compact">${field('Email','email','','type="email" required autocomplete="email"')}${field('Password','password','','type="password" required autocomplete="current-password"')}${btn('Sign In','type="submit"')}</form>`):`<a class="btn blue" href="${e(link)}">Sign In</a>`}`;
}
function recent(){
 return state.records.length?state.records.map(p=>`<article class="ops-job"><strong>${e(p.id)}</strong> ${tag(messages[p.status]||p.status)}<p>${dollars(p.totalCents)} · ${e(p.group==='moving'?'Moving':groupNames[p.group]||p.group)}${p.reviewRequired?' · Review required':''}</p>
  ${btn('Manage','data-action="manage" data-id="'+e(p.id)+'"','outline')}</article>`).join(''):'<p class="muted">No payments to display.</p>';
}
function overview(){
 return `<div class="finance-grid">${Object.entries(metricNames).map(([key,title])=>`<div class="finance-metric"><span>${title}</span><strong>${dollars(state.totals[key])}</strong></div>`).join('')}</div>
 <div class="finance-columns">${panel('Recent payments',recent())}${panel('Quote a ride or delivery',`<form class="ops-form ops-stack" data-form="quote">${field('Booking reference','ref',state.routeRef||'','required maxlength="128"')}
 ${btn('Look up route','type="button" data-action="inspect-ride"','outline')}
 ${state.routeInfo?`<p class="finance-reference">Pickup: ${e(state.routeInfo.pickup)} ${e(state.routeInfo.pickupPostal||'')}<br>Destination: ${e(state.routeInfo.destination)} ${e(state.routeInfo.destinationPostal||'')}
   ${state.routeInfo.fare?.routeBaseCents!=null?`<br>${state.routeInfo.fare.minimum?'Starting base':'Fixed base'}: ${dollars(state.routeInfo.fare.routeBaseCents)} · Surcharges: ${dollars(state.routeInfo.fare.redDeerPickupCents+state.routeInfo.fare.regionalSurchargeCents)}`:''}</p>`:''}
 ${state.routeInfo&&!state.routeInfo.verified?`<div class="ops-stack">
   ${field('Verified pickup postal code','pickupPostal',state.routeInfo.pickupPostal,'maxlength="7"')}
   ${field('Verified destination postal code','destinationPostal',state.routeInfo.destinationPostal,'maxlength="7"')}
   ${check('Both addresses and the planned ride are in Alberta','verified')}
   ${btn('Verify Alberta route','type="button" data-action="verify-route"','outline')}
 </div>`:''}
 ${zoneSelect('Verified pickup zone','fromZone',state.routeInfo?.from)}${zoneSelect('Verified destination zone','toZone',state.routeInfo?.to)}
 ${field('Manual base fare before fees and tax (CAD)','base','','inputmode="decimal"')}
 <p class="muted">Checkout adds 5% GST to the fare and required fees.</p>
 <p class="muted">Fixed flyer fares use the confirmed route. For a starting-price or unlisted route, enter the base before surcharges.</p>${btn('Save quote','type="submit"')}</form>`)}</div>`;
}
function settings(){
 const cfg=state.settings||{methods:[],commissions:{},paymentNotes:{}};
 return panel('Commission & payment methods',`<form class="ops-form ops-stack" data-form="settings"><fieldset><legend>Commission rates</legend><p>Passenger fares are split 80% to the driver and 20% to ED’S before GST. Drivers receive in-app tips separately.</p>
 ${Object.entries(groupNames).filter(([key])=>key!=='transportation').map(([key,label])=>field(label+' (%)',key,decimal(cfg.commissions?.[key]),'required type="number" min="0" max="100" step="0.01"')).join('')}</fieldset>
 <fieldset><legend>Enabled methods</legend>${Object.entries(methodNames).map(([key,[label]])=>check(e(label),key,cfg.methods?.includes(key))).join('')}</fieldset>
 ${['etransfer','invoice','cash','interac','samsung'].map(key=>field(methodNames[key][0]+' instructions','note_'+key,cfg.paymentNotes?.[key],'maxlength="400"')).join('')}
 ${btn('Save settings','type="submit"')}</form>`);
}
function rideFares(){
 const cfg=state.fareConfig||{};
 const mappings=Object.entries(cfg.postalZones||{}).map(([postal,zone])=>postal+' | '+zone).join('\n');
 const policy=state.routePolicy||{};
 const cost=(label,key)=>field(label,key,policy[key]==null?'':decimal(policy[key]),'type="number" min="0.01" max="10000" step="0.01"');
 const zoneBlank='Choose an Alberta fare zone';
 return panel('Alberta postal coverage',`<form class="ops-form ops-stack" data-form="ride-fares">
 <label>Verified postal-code zones<textarea name="postalZones" rows="8" placeholder="Full code or prefix | zone">${e(mappings)}</textarea></label>
 <p class="muted">Enter one verified Alberta code or prefix per line with a zone slug, such as red-deer-north or calgary. Full postal codes override prefixes. Use full codes for airports.</p>
 ${btn('Save postal coverage','type="submit"')}</form>`)+panel('Route pricing',`<form class="ops-form ops-stack" data-form="route-price">
 ${zoneSelect('Pickup zone','from',policy.from,zoneBlank)}
 ${zoneSelect('Destination zone','to',policy.to,zoneBlank)}
 ${btn('Load saved route','type="button" data-action="load-route-price"','outline')}
 <label>Pricing method<select name="mode">
   <option value="quote" ${!policy.mode||policy.mode==='quote'?'selected':''}>Request a quote</option>
   <option value="market" ${policy.mode==='market'?'selected':''}>UberX benchmark and cost floor</option>
   <option value="fixed" ${policy.mode==='fixed'?'selected':''}>Fixed fare</option>
 </select></label>
 ${cost('Sustainable minimum including required fees, before GST (CAD)','minimumFareCents')}
 ${cost('Fixed fare including required fees, before GST (CAD)','fixedFareCents')}
 ${cost('Comparable UberX total including tax (CAD)','benchmarkCents')}
 ${field('Benchmark checked on','checkedOn',policy.checkedOn,'type="date"')}
 ${field('Uber route source','reference',policy.reference,'type="url" maxlength="500"')}
 ${field('Target discount (%)','discount',policy.discountBps==null?'12.5':policy.discountBps/100,'type="number" min="10" max="15" step="0.01"')}
 <p class="muted">Benchmarks expire after 30 days. An estimate never goes below the sustainable minimum. Published local fares stay in effect.</p>
 ${btn('Save route pricing','type="submit"')}</form>`);
}

function manage(){
 return `<div class="finance-columns">
 ${panel('Manage payment',`<form class="ops-form ops-stack" data-form="manage">
 ${field('Payment ID','id',state.selected,'required maxlength="128"')}
 <label>Action<select name="action"><option value="offline">Confirm offline funds received by ED’S</option><option value="invoice">Record a business invoice</option><option value="risk">Clear fraud review</option><option value="refund">Refund full payment or refresh refund</option><option value="void-move">Void an unpaid moving payment</option><option value="release">Release completed-job earnings</option></select></label>
 ${field('Verified reference, review note or refund reason','note','','maxlength="250"')}
 ${field('Invoice due date (for business billing)','dueDate','','type="date"')}
 ${check('Offline funds have been collected and remitted to ED’S','treasury')}
 ${check('ED’S confirmed no funds were received (voiding a moving payment)','unpaid')}
 ${btn('Apply action','type="submit"')}</form>`)}
 ${panel('Recent payments',recent())}</div>`;
}
function payout(){
 const entries=state.allocations.length?state.allocations.map(p=>`<article class="ops-job"><strong>${e(p.role==='driver'?'Driver':'Merchant')} · ${dollars(p.amountCents)}</strong> ${tag(messages[p.status]||p.status)}<p>${e(p.id)}</p>
 ${btn('Use payout ID','data-action="select-payout" data-id="'+e(p.id)+'"','outline')}</article>`).join(''):'<p class="muted">No allocations to display.</p>';
 return `<div class="finance-columns">${panel('Recipient account',`<form class="ops-form ops-stack" data-form="recipient"><label>Recipient type<select name="role"><option value="driver">Driver</option><option value="merchant">Merchant</option></select></label>
 ${field('ED’S account ID','uid','','required maxlength="128"')}${field('Stripe connected account ID','account','','required placeholder="acct_…"')}${check('Eligible for weekly standard payouts','weekly')}${btn('Link account','type="submit"')}</form>`)}
 ${panel('Send or reconcile a payout',`<form class="ops-form ops-stack" data-form="payout">${field('Allocation ID','id',state.payoutId,'required maxlength="128"')}
 <label>Speed<select name="method"><option value="standard">Standard</option><option value="instant">Instant if eligible</option></select></label>${btn('Send or check payout','type="submit"')}</form>`)}</div>${panel('Recent allocations',entries)}`;
}
function staff(){
 if(!state.owner&&!preview) return panel('Access restricted','<p>A Payments Admin account is required.</p>');
 const pages={overview:'Overview',settings:'Commissions',rideFares:'Ride Pricing',manage:'Refunds & reconciliation',payout:'Payouts'};
 return `<div class="finance-intro"><div class="eyebrow">ED’S Transport &amp; Delivery</div><h1>Payments Admin</h1><p>Review collected payments, GST, and amounts owed to drivers and merchants.</p></div>
 <div class="actions">${Object.entries(pages).map(([key,title])=>btn(title,'data-tab="'+key+'" aria-current="'+(key===state.tab?'page':'false')+'"',key===state.tab?'blue':'outline')).join('')}</div><div class="ops-section">${{overview,settings,rideFares,manage,payout}[state.tab]()}</div>`;
}
function render(){
 const body=!state.ready?'<p role="status">Loading…</p>':!state.user&&!preview?signIn():admin?staff():(preview||state.customerVerified?checkout():verificationRequired());
 root.innerHTML=heading()+`<main id="main" class="finance-wrap">${preview?'<div class="ops-banner"><strong>Demo payments</strong><span>Sample data. No money is collected or transferred.</span></div>':''}<p class="ops-message ${state.bad?'':'good'}" id="finance-notice" role="status">${e(state.notice)}</p>${body}</main>`;
}
function note(message='',bad=false){
 state.notice=message;state.bad=bad;
 const el=document.getElementById('finance-notice');
 if(el){el.textContent=message;el.classList.toggle('good',!bad);}
}
const amount=(value,max=1000000)=>{
 if(!/^\d{1,8}(\.\d{1,2})?$/.test(value.trim())) throw Error('Enter an amount with up to two decimal places.');
 const [dollars,cents='']=value.trim().split('.');
 const total=Number(dollars)*100+Number(cents.padEnd(2,'0'));
 if(total>max) throw Error('This amount exceeds the allowed maximum.');
 return total;
};
async function readPayment(){
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(state.ref)) throw Error('Enter a valid booking or order reference.');
 if(preview){
   state.payment=state.kind==='moving'?null:{...basePay,kind:state.kind,fulfillment:state.kind==='trip'?'ride':'delivery',ref:state.ref,id:state.kind+'_'+state.ref};
   return;
 }
 const uid=state.user?.uid,kind=state.kind,ref=state.ref;
 const current=()=>uid&&state.user?.uid===uid&&api.auth.currentUser?.uid===uid&&state.kind===kind&&state.ref===ref;
 if(kind==='moving'){
   const terms=await api.call('getMovingAgreement',{id:ref});
   if(!current())return;
   state.agreement=terms;
   if(!terms.accepted){state.payment=null;return;}
 }
 const payment=await api.call('getEdPayment',{kind,ref});
 if(current()) state.payment=payment;
}
const loadTotals=async()=>{
 if(preview) return;
 state.totals=await api.call('edPaymentTotals',{});
 if(!state.locked&&!document.activeElement?.closest('form')) render();
};
async function refreshPayment(){
 if(preview) return;
 await readPayment();
 if(params.get('return')==='paypal'&&params.get('token')&&state.payment?.method==='paypal'&&state.payment.status==='checkout'){
   await api.call('captureEdPayPal',{id:state.payment.id,token:params.get('token')});
   await readPayment();
 }
}
function recentWatch(collection,field){
 const {db,store}=api;
 const query=db.query(db.collection(store,collection),db.orderBy('updatedAt','desc'),db.limit(30));
 stops.push(db.onSnapshot(query,snapshot=>{
   state[field]=snapshot.docs.map(doc=>({id:doc.id,...doc.data()}));
   if(!state.locked&&!document.activeElement?.closest('form')) render();
 },error=>note(error.message,true)));
}
async function initialize(){
 if(preview){
   state.payment={...basePay,kind:state.kind,fulfillment:state.kind==='trip'?'ride':'delivery',ref:state.ref||basePay.ref};
   state.ref=state.payment.ref;
   state.settings={methods:Object.keys(methodNames),commissions:{transportation:1000,food:1200,grocery:900,parcel:1000},paymentNotes:basePay.paymentNotes};
   state.totals={gross:184750,commissions:18780,taxes:8525,tips:10300,driver:76400,merchant:41250};
   state.records=[{...basePay,status:'paid'},{...basePay,id:'order_ED-M105',kind:'order',group:'food',totalCents:2450,status:'paid'}];
   state.allocations=[{id:'trip_ED-1048_driver',role:'driver',status:'available',amountCents:2880}];
   render();return;
 }
 try{
   const cdn='https://www.gstatic.com/firebasejs/11.10.0/firebase-';
   const [appSdk,authSdk,db,fn]=await Promise.all(['app','auth','firestore','functions'].map(name=>import(cdn+name+'.js')));
   const app=appSdk.initializeApp(firebaseConfig),auth=authSdk.getAuth(app),store=db.getFirestore(app);
   const functions=fn.getFunctions(app,'northamerica-northeast1');
   api={auth,authSdk,db,store,call:async(name,data)=>(await fn.httpsCallable(functions,name)(data)).data};
   await useSessionAuth(authSdk,auth);
   authSdk.onAuthStateChanged(auth,async user=>{
     stops.forEach(stop=>stop());stops=[];
     Object.assign(state,{user,owner:false,ready:true,payment:null,agreement:null,records:[],allocations:[],totals:{},settings:null,customerVerified:false,fareConfig:null,routeInfo:null,routeRef:null,routePolicy:null,selected:null,payoutId:null,notice:''});
     render();
     if(!user)return;
     try{
       if(admin){
         const {claims}=await authSdk.getIdTokenResult(user,true);
         if(auth.currentUser?.uid!==user.uid)return;
         state.owner=claims.paymentAdmin===true;
         if(!state.owner){render();return;}
         const [settings,fares]=await Promise.all([db.getDoc(db.doc(store,'paymentSettings','default')),db.getDoc(db.doc(store,'paymentSettings','rideFares'))]);
         if(auth.currentUser?.uid!==user.uid)return;
         state.settings=settings.data();state.fareConfig=fares.data();
         recentWatch('payments','records');recentWatch('paymentAllocations','allocations');
         await loadTotals();
       }else{
         const allowed=await canOpenCustomerData(authSdk,user);
         if(auth.currentUser?.uid!==user.uid)return;
         state.customerVerified=allowed;
         if(allowed&&state.ref) await refreshPayment();
       }
       if(auth.currentUser?.uid===user.uid) render();
     }catch(error){if(auth.currentUser?.uid===user.uid){render();note(error.message,true);}}
   });
 }catch{state.ready=true;render();note('Payments could not connect to Firebase.',true);}
}
async function start(method,tip){
 const p=state.payment;
 if(preview){
   p.tipCents=tip;p.totalCents=p.baseCents+p.taxCents+tip;p.method=method;
   p.status=['stripe','paypal'].includes(method)?'paid':'awaiting_collection';
   render();note('Demo payment updated. No funds moved.');return;
 }
 const result=await api.call('beginEdPayment',{id:p.id,method,tipCents:tip});
 if(result.url){location.assign(result.url);return;}
 await refreshPayment();render();
}
async function submit(form){
 const fields=new FormData(form);
 switch(form.dataset.form){
   case 'signin':await api.authSdk.signInWithEmailAndPassword(api.auth,fields.get('email').trim(),fields.get('password'));return;
   case 'find':
     state.kind=fields.get('kind');state.ref=fields.get('ref').trim();state.payment=null;state.agreement=null;
     render();await readPayment();render();return;
   case 'accept-move':{
     const terms=state.agreement;
     if(state.kind!=='moving'||!terms||terms.accepted||!fields.has('accepted')) return;
     await api.call('acceptMovingAgreement',{id:state.ref,version:terms.version,quoteVersion:terms.quoteVersion,accepted:true});
     try{await readPayment();}finally{render();}
     return;
   }
   case 'start':await start(fields.get('method'),amount(fields.get('tip')||'0',50000));return;
   case 'settings':{
     const data={commissions:Object.fromEntries(Object.keys(groupNames).map(key=>[key,key==='transportation'?2000:amount(fields.get(key),10000)])),
       methods:Object.keys(methodNames).filter(key=>fields.has(key)),
       paymentNotes:Object.fromEntries(['etransfer','invoice','cash','interac','samsung'].map(key=>[key,fields.get('note_'+key)]))};
     if(!preview) await api.call('setEdPaymentSettings',data);
     state.settings=data;render();note('Payment settings saved.');return;
   }
   case 'ride-fares':{
     const postalZones=fields.get('postalZones').split(/\r?\n/).filter(line=>line.trim()).map(line=>{
       const [postal,zone,...extra]=line.split('|').map(value=>value.trim());
       if(!postal||!zone||extra.length||!/^([a-z0-9]+-)*[a-z0-9]+$/.test(zone)) throw Error('Use Alberta postal code or prefix | zone on each line.');
       return {postal,zone};
     });
     const data={postalZones};
     if(!preview) await api.call('setEdRideFares',data);
     state.fareConfig={...data,postalZones:Object.fromEntries(postalZones.map(({postal,zone})=>[postal,zone]))};
     render();note('Ride pricing saved.');return;
   }
   case 'route-price':{
     const mode=fields.get('mode'),from=fields.get('from'),to=fields.get('to');
     const data={mode,from,to,minimumFareCents:amount(fields.get('minimumFareCents'))};
     if(mode==='fixed') data.fixedFareCents=amount(fields.get('fixedFareCents'));
     if(mode==='market') Object.assign(data,{
       benchmarkCents:amount(fields.get('benchmarkCents')),checkedOn:fields.get('checkedOn'),
       reference:fields.get('reference').trim(),discountBps:amount(fields.get('discount'),1500)
     });
     if(!preview) await api.call('setEdRideRoutePricing',data);
     state.routePolicy=data;render();note('Route pricing saved.');return;
   }
   case 'quote':{
     const data={ref:fields.get('ref').trim(),fromZone:fields.get('fromZone'),toZone:fields.get('toZone'),
       baseCents:fields.get('base').trim()?amount(fields.get('base')):null};
     if(!preview) await api.call('quoteEdFare',data);
     else{
       const baseCents=data.baseCents??basePay.baseCents,taxCents=Math.round(baseCents/20);
       state.records.unshift({...basePay,...data,id:'trip_'+data.ref,baseCents,taxCents,totalCents:baseCents+taxCents});
     }
     state.routeRef=null;state.routeInfo=null;render();note('Fare quote saved.');return;
   }
   case 'manage':{
     const id=fields.get('id').trim(), action=fields.get('action'), text=fields.get('note').trim();
     if(action==='void-move'){
       if(!text||!fields.has('unpaid')) throw Error('Confirm the moving payment is unpaid and enter a reconciliation note.');
       if(!preview) await api.call('voidEdMovingPayment',{id,reason:text,unpaid:true});
       render();note(preview?'Demo action recorded.':'Unpaid moving payment voided.');return;
     }
     if(action==='offline'&&(!fields.has('treasury')||!text)) throw Error('Confirm ED’S received the funds and enter a receipt reference.');
     if(action==='invoice'&&(!text||!fields.get('dueDate'))) throw Error('Enter the verified invoice number and due date.');
     if(['risk','refund'].includes(action)&&!text) throw Error('Enter a review note or refund reason.');
     if(action==='refund'&&!confirm('Confirm a full refund or check an existing refund?'))return;
     const names={offline:'confirmEdOffline',invoice:'issueEdBusinessInvoice',risk:'clearEdRiskReview',refund:'refundEdPayment',release:'createEdAllocations'};
     const result=preview?null:await api.call(names[action],{id,reference:text,treasury:fields.has('treasury'),note:text,reason:text,number:text,dueDate:fields.get('dueDate')});
     if(preview){
       const sample=state.records.find(record=>record.id===id);
       if(sample&&action==='refund')sample.status='refunded';
       if(sample&&action==='offline')sample.status='paid';
     }
     if(!preview&&action!=='release')await loadTotals();
     render();note(result?.status?'Payment status: '+(messages[result.status]||result.status)+'.':preview?'Demo action recorded.':'Action completed.');return;
   }
   case 'recipient':{
     const data={role:fields.get('role'),uid:fields.get('uid').trim(),account:fields.get('account').trim(),weekly:fields.has('weekly')};
     if(!/^acct_[A-Za-z0-9]{6,}$/.test(data.account)) throw Error('Enter a Stripe connected account ID.');
     if(!preview)await api.call('linkEdPayoutAccount',data);
     render();note(preview?'Sample account linked.':'Recipient account linked.');return;
   }
   case 'payout':{
     if(!confirm('Send the selected payout or check its current provider status?'))return;
     const id=fields.get('id').trim(),method=fields.get('method');
     if(!preview){
       const result=await api.call('sendEdPayout',{id,method});
       await loadTotals();render();note('Payout: '+(messages[result.status]||result.status)+'.');
     }else{const sample=state.allocations.find(item=>item.id===id);if(sample)sample.status='paid';render();note('Demo payout updated. No funds moved.');}
     return;
   }
 }
}
async function click(button){
 const {action,tab,id}=button.dataset;
 if(tab){state.tab=tab;if(tab==='overview'&&!preview)await loadTotals();render();return;}
 if(action==='logout'){await api.authSdk.signOut(api.auth);return;}
 if(action==='load-route-price'){
   const form=button.closest('form'),from=form.elements.from.value,to=form.elements.to.value;
   if(!from||!to) throw Error('Choose both Alberta fare zones.');
   const key=[from,to].sort().join('__');
   const saved=preview?null:(await api.db.getDocFromServer(api.db.doc(api.store,'rideRoutePricing',key))).data();
   state.routePolicy={...saved,from,to};render();note(saved?'Saved route loaded.':'No saved policy for this route.');return;
 }
 if(action==='verify-route'){
   const form=button.closest('form');
   if(form.elements.ref.value.trim()!==state.routeRef) throw Error('Look up this booking before verifying the route.');
   if(!form.elements.verified.checked) throw Error('Confirm both addresses and the planned ride are in Alberta.');
   if(!preview){
     await api.call('verifyEdRideCoverage',{tripId:state.routeRef,pickupPostal:form.elements.pickupPostal.value,
       destinationPostal:form.elements.destinationPostal.value,verified:true});
     state.routeInfo=await api.call('inspectEdRideRoute',{ref:state.routeRef});
   }else state.routeInfo={...state.routeInfo,verified:true};
   render();note('Alberta route verified.');return;
 }
 if(action==='inspect-ride'){
   const form=button.closest('form'),ref=form.elements.ref.value.trim();
   if(!ref) throw Error('Enter the booking reference.');
   state.routeInfo=preview?{pickup:'Sample address, North Red Deer',destination:'Sample address, South Red Deer',from:'red-deer-north',to:'red-deer-south'}:
     await api.call('inspectEdRideRoute',{ref});
   state.routeRef=ref;render();return;
 }
 if(action==='manage'){state.selected=id;state.tab='manage';render();return;}
 if(action==='select-payout'){state.payoutId=id;render();return;}
 if(action==='resume'){await start(state.payment.method,state.payment.tipCents);return;}
 if(action==='refresh'){if(!preview)await refreshPayment();render();}
}
async function handle(run,control){
 if(state.locked)return;
 state.locked=true;
 if(control)control.disabled=true;
 note('');
 try{await run();}
 catch(error){note(error.message||'Unable to complete the payment action.',true);}
 finally{state.locked=false;if(control?.isConnected)control.disabled=false;}
}
root.addEventListener('click',event=>{const b=event.target.closest('[data-action],[data-tab]');if(b)handle(()=>click(b),b);});
root.addEventListener('submit',event=>{event.preventDefault();handle(()=>submit(event.target),event.submitter);});
initialize();
