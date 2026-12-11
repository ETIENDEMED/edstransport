import {firebaseConfig} from './config.js';
import {canOpenCustomerData,useSessionAuth} from './customer-access.js';
import {ridePlanner,mountRidePlanner,serviceInfo,businessEmail} from './ride-planner.js';

const paths = {
  car:'<path d="m5 16-1 2v2m15-4 1 2v2M3 13l2-5a2 2 0 0 1 2-1h10a2 2 0 0 1 2 1l2 5v4H3zM6 13h2m8 0h2"/>',
  box:'<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10M7 5l9 4"/>',
  plane:'<path d="M22 2 9 15m13-13-8 20-5-7-7-5z"/>',
  bag:'<path d="M4 8h16l1 13H3zM8 9V6a4 4 0 0 1 8 0v3"/>',
  heart:'<path d="M20.8 5.6a5.4 5.4 0 0 0-8.8 1A5.4 5.4 0 0 0 3.2 13L12 21l8.8-8a5.4 5.4 0 0 0 0-7.4Z"/><path d="M7 12h3l1-2 2 4 1-2h3"/>',
  pin:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  people:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 4v2"/>'
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
const menu = document.querySelector('.menu');
menu.onclick = () => menu.setAttribute('aria-expanded', document.getElementById('navlinks').classList.toggle('open'));
const services = [
  ['book','car','Ride Service','Local, scheduled and out-of-town rides.'],
  ['airport','plane','Airport Transportation','Plan your ride to or from the terminal.'],
  ['grocery','bag','Grocery Delivery','Get your grocery order brought to your door.'],
  ['medical','heart','Medical Appointments','Schedule transportation to your appointment.'],
  ['delivery','box','Delivery Services','Groceries, parcels, prescriptions and documents.'],
  ['moving','box','Moving Services','Choose a day to move your furniture, boxes and belongings.']
];
const route = location.pathname.split('/').filter(Boolean)[0] || 'home';
const active = [...document.querySelectorAll('nav a')].find(link=>link.pathname===(route==='home'?'/':'/'+route+'/'));
if(active) active.setAttribute('aria-current','page');
const button = (href,label,cls='') => `<a class="btn ${cls}" href="${href}">${label}</a>`;
const card = ([id,glyph,title,description]) => `<a class="card" href="/${id}/"><span class="icon">${icon(glyph)}</span><h3>${title}</h3><p>${description}</p><strong>Explore service</strong></a>`;
const pages = {
  about:['About Us','Community comes first.','ED’s brings everyday rides and deliveries together for Alberta communities.','From getting to an appointment to sending a parcel across town, find the right service for the trip you need.'],
  book:['Book a Ride','Where are you headed?','Request a local or out-of-town ride, now or for a later pickup.','Enter your addresses and review your request. You’ll sign in when you’re ready to send it.'],
  delivery:['Delivery Services','Send it across town.','Request grocery delivery, parcel delivery, prescription pickup or document delivery.','Enter the pickup and delivery addresses. For prescription pickups, arrange authorization with the pharmacy before booking.'],
  airport:['Airport Transportation','Start your trip on the right foot.','Schedule a ride to or from the airport with your terminal as a pickup or destination.','For airport pickups, add the terminal or designated pickup area to the address so your driver can find you.'],
  grocery:['Grocery Delivery','Groceries to your door.','Place your order with the store, then request delivery to your home.','Have the store address and your order pickup details ready when you book.'],
  medical:['Medical Appointments','Plan your ride to your appointment.','Request scheduled transportation to a clinic, hospital or other appointment.','For a return trip, submit a separate request when you know your pickup time. For a medical emergency, call 911.'],
  moving:['Moving Services','Request a moving day','Choose a day and tell us what you need moved in Central Alberta.','Enter both addresses and describe the items, stairs, or elevator access. ED’S will confirm availability and price before booking.'],
  contact:['Contact','Get in touch with ED’s.','Ask about service coverage, bookings, or deliveries in Alberta.','To help with an existing booking, include your booking reference.']
};
const communityPhotos = `<div class="community-photos" aria-label="Photos of Springbrook and Penhold">
  <figure><img src="/springbrook.webp" alt="Homes beside a pond in Springbrook, Alberta" width="1250" height="833" loading="lazy"><figcaption><strong>Springbrook</strong><small>2021 · <a href="https://commons.wikimedia.org/wiki/File:Springbrook,_Red_Deer_County.jpg">Ribbet32</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a> · Resized</small></figcaption></figure>
  <figure><img src="/penhold.webp" alt="Exterior of the Penhold Museum in Penhold, Alberta" width="1250" height="833" loading="lazy"><figcaption><strong>Penhold</strong><small>2019 · <a href="https://commons.wikimedia.org/wiki/File:Penhold_Museum.jpg">Ribbet32</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a> · Resized</small></figcaption></figure>
</div>`;
const main = document.querySelector('main');
if(route==='home'){
  main.innerHTML = `<section class="hero"><div class="wrap hero-inner"><div class="hero-copy"><div class="eyebrow">Springbrook · Penhold · Central Alberta</div><h1>Request a Ride <br><span>with ED’S</span></h1><p>Request a ride now or schedule a pickup in Central Alberta.</p><a class="hero-coverage" href="#service-area">Check our service area</a></div><img class="mobile-car" src="/eds-corolla.webp" alt="ED’s branded black Toyota Corolla" width="1672" height="941">${ridePlanner(route,Boolean(firebaseConfig))}</div></section><div class="wrap">${serviceInfo}</div><section class="strip"><div class="wrap"><span>${icon('pin')} Alberta focused</span><span>${icon('clock')} Scheduled rides</span><span>${icon('people')} Community first</span></div></section><section class="section"><div class="wrap"><div class="center"><div class="eyebrow">Our services</div><h2>Find the right ride</h2><p class="intro">Book local, scheduled, airport, medical or out-of-town transportation. Delivery services are also available.</p></div><div class="cards">${services.map(card).join('')}</div></div></section><section class="section pale"><div class="wrap split"><div class="copy"><div class="eyebrow">Our mission</div><h2>Connecting Central Alberta.</h2><p class="intro">ED’S helps bridge gaps in rural transit with safe, dependable rides at fair, transparent prices. We help workers, students, and neighbours across Red Deer County and nearby communities get to work, school, and essential errands so they can stay connected and independent.</p>${button('/about/','Meet ED’s','blue')}</div>${communityPhotos}</div></section>`;
}else if(route==='account'){
  import('./customer-account.js').then(({mountCustomerAccount})=>mountCustomerAccount(main))
    .catch(()=>{main.textContent='Customer accounts could not load. Please try again.';});
}else if(pages[route]){
  const [title,heading,lead,body]=pages[route];
  document.title=`${title} | ED’S Transport & Delivery`;
  const contact = firebaseConfig ? `<form class="contact-form" id="contact"><label>Name<input name="name" required maxlength="100" autocomplete="name"></label><label>Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label><label>Message<textarea name="message" required maxlength="2000"></textarea></label><button class="btn blue" type="submit">Send message</button><p class="status" role="status"></p></form>` : '<div class="contact-form contact-email"><h3>Call or email ED’S</h3><p>For rides and pickup availability, call <a href="tel:+15879885081">(587) 988-5081</a>. For general questions, email '+businessEmail+'.</p></div>';
  main.innerHTML=`<section class="subhero"><div class="wrap"><div class="eyebrow">ED’s Transport & Delivery</div><h1>${title}</h1><p>${lead}</p></div></section><section class="section pale"><div class="wrap split"><div class="detail copy"><h2>${heading}</h2><p class="intro">${body}</p>${route==='contact' && firebaseConfig ? '<p class="contact-email">Email '+businessEmail+' for general questions.</p>' : route==='about' ? button('/book/','Book a Ride','blue') : route==='delivery' ? button('/marketplace/','Shop the Marketplace','blue') : route==='book'?'<p>Rides within Red Deer include a $2 pickup fee. Rides involving Innisfail, Blackfalds or Lacombe include a $5 surcharge, once per ride. We add 5% GST to your fare and any required fees.</p><p>For a flight or appointment, use the <a href="/airport/">airport</a> or <a href="/medical/">medical ride planner</a>.</p>':''}</div>${route==='about' ? communityPhotos : route==='contact' ? contact : ridePlanner(route,Boolean(firebaseConfig))}</div></section>${route==='book'?'<div class="wrap">'+serviceInfo+'</div>':''}<section class="section"><div class="wrap"><h2>Explore services</h2><div class="cards">${services.map(card).join('')}</div></div></section>`;
}else{
  main.innerHTML='<section class="section wrap"><h1>Page unavailable</h1><p><a href="/">Return home</a></p></section>';
}

const booking = document.getElementById('booking');
mountRidePlanner(route,{configured:Boolean(firebaseConfig),send:sendRide});

const contact = document.getElementById('contact');
if(contact) contact.onsubmit=event=>{
  event.preventDefault();
  const values=Object.fromEntries([...new FormData(contact)].map(([key,value])=>[key,value.trim()]));
  if(!values.name||!values.email||!values.message){
    contact.querySelector('.status').textContent='Enter your name, email address and message.';
    return;
  }
  sendInquiry(contact,values);
};

const submissionAttempts=new WeakMap();
async function createOnce(db,ref,payload,uid){
  try{await db.setDoc(ref,payload);}
  catch(error){
    // A response can be lost after the original create succeeds.
    const existing=await db.getDocFromServer(ref).catch(()=>null);
    if(existing?.data()?.customerId!==uid) throw error;
  }
}

async function servicesForSubmission() {
  const base='https://www.gstatic.com/firebasejs/11.10.0/';
  const [{initializeApp,getApps},auth,db]=await Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-firestore.js')]);
  const app=getApps()[0] || initializeApp(firebaseConfig);
  const account=auth.getAuth(app);
  await useSessionAuth(auth,account);
  return {auth,account,db,store:db.getFirestore(app)};
}

async function sendRide(values) {
  const {auth,account,db,store}=await servicesForSubmission();
  const user=account.currentUser;
  if (!user) return {signIn:true};
  if (!await canOpenCustomerData(auth,user)) return {signIn:true,verify:true};
  if (account.currentUser?.uid!==user.uid) return {signIn:true};
  const fingerprint=JSON.stringify([user.uid,values]);
  let attempt=submissionAttempts.get(booking);
  if (values.category==='moving') {
    if (attempt?.fingerprint!==fingerprint) {
      attempt={fingerprint,id:crypto.randomUUID()};
      submissionAttempts.set(booking,attempt);
    }
    const {getFunctions,httpsCallable}=await import('https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js');
    if (account.currentUser?.uid!==user.uid) return {signIn:true};
    const submitMove=httpsCallable(getFunctions(account.app,'northamerica-northeast1'),'requestMove');
    const result=await submitMove({...values,id:attempt.id});
    submissionAttempts.delete(booking);
    return result.data;
  }
  if (attempt?.fingerprint!==fingerprint) {
    attempt={fingerprint,ref:db.doc(db.collection(store,'trips'))};
    submissionAttempts.set(booking,attempt);
  }
  const payload={...values,customerId:user.uid,status:'requested',createdAt:db.serverTimestamp()};
  if (payload.scheduledAt) payload.scheduledAt=db.Timestamp.fromDate(new Date(payload.scheduledAt));
  await createOnce(db,attempt.ref,payload,user.uid);
  submissionAttempts.delete(booking);
  return {id:attempt.ref.id};
}

async function sendInquiry(form,values) {
  const status=form.querySelector('.status');
  if (!firebaseConfig) {
    status.textContent='Online contact is currently unavailable. Call ED’S at (587) 988-5081.';
    return;
  }
  const submit=form.querySelector('[type=submit]');
  if (submit.disabled) return;
  submit.disabled=true;
  try {
    const {auth,account,db,store}=await servicesForSubmission();
    const user=account.currentUser || (await auth.signInWithPopup(account,new auth.GoogleAuthProvider())).user;
    if (!await canOpenCustomerData(auth,user)) {
      status.textContent='Verify your email in My Account before sending your message.';
      return;
    }
    const fingerprint=JSON.stringify([user.uid,values]);
    let attempt=submissionAttempts.get(form);
    if (attempt?.fingerprint!==fingerprint) {
      attempt={fingerprint,ref:db.doc(db.collection(store,'inquiries'))};
      submissionAttempts.set(form,attempt);
    }
    await createOnce(db,attempt.ref,{...values,customerId:user.uid,createdAt:db.serverTimestamp()},user.uid);
    status.textContent='Your message was sent.';
    submissionAttempts.delete(form);
    form.reset();
  } catch {
    status.textContent='The message couldn’t be sent. Try again or call ED’S.';
  } finally {
    submit.disabled=false;
  }
}
