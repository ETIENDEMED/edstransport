const phone = '<a href="tel:+15879885081">(587) 988-5081</a>';
export const businessEmail = '<a href="mailto:edwinanu@yahoo.ca">edwinanu@yahoo.ca</a>';
const deliveryServices = ['Grocery delivery','Parcel delivery','Prescription pickup','Document delivery'];
const postalPattern = /^T\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/;
const pickupTime = new Intl.DateTimeFormat('en-CA', {
  timeZone:'America/Edmonton', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', hourCycle:'h23'
});
const draftKey = 'eds-ride-review';
const draftLifetime = 30 * 60 * 1000;
const cad = new Intl.NumberFormat('en-CA', {style:'currency',currency:'CAD'});

function field(name, label, attributes) {
  return `<div class="planner-field"><label for="ride-${name}">${label}</label><input id="ride-${name}" name="${name}" aria-describedby="error-${name}" ${attributes}><span class="planner-error" id="error-${name}"></span></div>`;
}

export function ridePlanner(route, configured=true) {
  const delivery = ['delivery','grocery'].includes(route);
  const fixed = ['airport','medical'].includes(route);
  return `<section class="ride-planner booking" id="ride-planner" aria-labelledby="booking-title">
    <h2 id="booking-title">${delivery?'Plan your delivery':'Plan your ride'}</h2>
    <p class="planner-hint">${configured?'Review your details before you sign in to send a request.':'Review your details, then call or text ED’S to make your request.'}</p>
    <form id="booking" novalidate>
      ${delivery?`<label for="ride-service">Delivery service</label><select id="ride-service" name="service">${deliveryServices.map(service=>`<option>${service}</option>`).join('')}</select>`:fixed?'':`
      <fieldset class="planner-mode"><legend>When do you need a ride?</legend>
        <label><input type="radio" name="mode" value="now" checked><span>Ride now</span></label>
        <label><input type="radio" name="mode" value="scheduled"><span>Schedule a ride</span></label>
      </fieldset>`}
      ${route==='book'?'<label for="ride-type">Trip type</label><select id="ride-type" name="tripType"><option value="local">Local ride</option><option value="out-of-town">Out-of-town ride</option></select>':''}
      ${field('pickup','Pickup address','required maxlength="250" placeholder="Street address and town" autocomplete="off"')}
      ${field('destination',delivery?'Delivery address':'Destination address','required maxlength="250" placeholder="Street address and town" autocomplete="off"')}
      ${delivery?'':`<div class="planner-pair postal-fields">
        ${field('pickupPostal','Pickup postal code','maxlength="7" placeholder="T4S 1V6" autocapitalize="characters" autocomplete="off"')}
        ${field('destinationPostal','Destination postal code','maxlength="7" placeholder="T0M 1R0" autocapitalize="characters" autocomplete="off"')}
        <p class="planner-hint">Add postal codes if you know them. They help ED’S check your route and fare.</p>
      </div>`}
      ${delivery?'':`<fieldset class="planner-schedule" ${fixed?'':'hidden'}><legend>Pickup date and time in Alberta</legend><div class="planner-pair">
        ${field('date','Pickup date','type="date" required')}
        ${field('time','Pickup time','type="time" required')}
      </div></fieldset>`}
      ${route==='home'?'':field('pickupDetails','Pickup instructions (optional)','maxlength="300" autocomplete="off"')}
      <button class="btn" type="submit">${delivery?'Review delivery request':'Review ride request'}</button>
    </form>
    <section id="ride-review" class="ride-review" aria-labelledby="ride-review-title" hidden></section>
    <p id="ride-status" class="status" role="status" aria-live="polite"></p>
  </section>`;
}

export const serviceInfo = `<aside id="service-area" class="planner-service" aria-label="Ride service information">
  <div><h2>Where we ride</h2><p>Red Deer, Springbrook, Penhold, Gasoline Alley, Innisfail, Blackfalds and Lacombe. Airport trips to Calgary and Edmonton can be scheduled. Call ED’S to check other routes.</p></div>
  <div><h2>Available seven days a week</h2><p>Call or text ${phone} for today’s operating hours and pickup availability.</p><p>Email ${businessEmail} for general questions.</p></div>
  <div><h2>After you request a ride</h2><p>ED’S reviews your route, fare and driver availability. After you submit, keep your reference number. Wait for ED’S to confirm a driver and pickup.</p></div>
</aside>`;

function albertaValues(date) {
  return Object.fromEntries(pickupTime.formatToParts(date).map(part=>[part.type,part.value]));
}

export function formatMovingDay(value) {
  const date = new Date(value+'T12:00:00Z');
  return Number.isFinite(date.getTime()) ?
    new Intl.DateTimeFormat('en-CA',{timeZone:'America/Edmonton',dateStyle:'full'}).format(date) : '';
}

function scheduledTime(date, time) {
  const intended = Date.parse(date + 'T' + time + 'Z');
  if (!Number.isFinite(intended)) return [];
  return [6,7].map(offset=>new Date(intended + offset * 3600000)).filter(candidate=>{
    const p = albertaValues(candidate);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}` === date + 'T' + time;
  });
}

function action(label, listener, className='btn') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click',listener);
  return button;
}

function paragraph(text) {
  const node = document.createElement('p');
  node.textContent = text;
  return node;
}

export function mountRidePlanner(route, {configured, send, estimate}) {
  const form = document.getElementById('booking');
  if (!form) return;
  const review = document.getElementById('ride-review');
  const status = document.getElementById('ride-status');
  const category = ['delivery','grocery'].includes(route)?'delivery':'ride';
  const fixedService = {airport:'Airport ride',medical:'Medical ride'}[route];
  const params = new URLSearchParams(location.search);
  const schedule = form.querySelector('.planner-schedule');
  const mode = form.elements.mode;
  const fields = Array.from(form.querySelectorAll('input[aria-describedby]'));
  let busy = false;

  if (route==='grocery') form.elements.service.value = deliveryServices[0];
  if (mode && (params.get('ride')==='scheduled' || params.get('service')==='scheduled')) mode.value = 'scheduled';

  function updateSchedule() {
    if (!schedule) return;
    schedule.hidden = !fixedService && mode.value!=='scheduled';
    const now = albertaValues(new Date());
    form.elements.date.min = `${now.year}-${now.month}-${now.day}`;
  }

  function setError(input, message) {
    const id = input.getAttribute('aria-describedby');
    document.getElementById(id).textContent = message;
    if (message) input.setAttribute('aria-invalid','true');
    else input.removeAttribute('aria-invalid');
  }

  function readRequest() {
    for (const input of fields) setError(input,'');
    const data = Object.fromEntries(new FormData(form));
    const errors = [];
    const flag = (key, message) => {
      const input = form.elements[key];
      setError(input,message);
      errors.push(input);
    };
    const values = {
      category,
      service: category==='delivery' ? data.service : fixedService ||
        (data.tripType==='out-of-town' ? 'Out-of-town ride' : mode.value==='scheduled' ? 'Scheduled ride' : 'Local ride'),
      pickup:data.pickup.trim(),destination:data.destination.trim()
    };
    if (!values.pickup) flag('pickup','Enter your pickup address.');
    if (!values.destination) flag('destination','Enter your destination address.');
    for (const key of ['pickupPostal','destinationPostal']) {
      const postal = data[key]?.replace(/[ -]/g,'').toUpperCase();
      if (!postal) continue;
      if (postalPattern.test(postal)) values[key] = postal;
      else flag(key,'Enter a valid Alberta postal code, such as T4S 1V6.');
    }
    if (data.pickupDetails?.trim()) values.pickupDetails = data.pickupDetails.trim();
    if (schedule && !schedule.hidden) {
      if (!data.date) flag('date','Choose a pickup date.');
      if (!data.time) flag('time','Choose a pickup time.');
      if (data.date && data.time) {
        const candidates = scheduledTime(data.date,data.time);
        if (!candidates.length) flag('time','Choose a valid local time in Alberta.');
        else if (candidates.length>1) flag('time','This time occurs twice when clocks change. Choose another time or call ED’S.');
        else if (candidates[0]<=Date.now()) flag('time','Choose a pickup date and time in the future.');
        else values.scheduledAt = candidates[0].toISOString();
      }
    }
    if (errors.length) {
      errors[0].focus();
      return null;
    }
    return values;
  }

  function openForm() {
    review.hidden = true;
    form.hidden = false;
    status.textContent = '';
    form.elements.pickup.focus();
  }

  function reviewRequest(values) {
    const isRide = values.category==='ride';
    const title = document.createElement('h3');
    title.id = 'ride-review-title';
    title.tabIndex = -1;
    title.textContent = isRide?'Review your ride request':'Review your delivery request';
    const date = values.scheduledAt?new Date(values.scheduledAt):null;
    const when = date?new Intl.DateTimeFormat('en-CA',{
      timeZone:'America/Edmonton',dateStyle:'full',timeStyle:'short'
    }).format(date)+' Alberta time':isRide?'As soon as a driver is available':'As soon as available';
    const back = action('Edit details',openForm,'btn outline-account');
    const submit = action(isRide?'Send ride request':'Send delivery request',submitRequest);
    const rows = document.createElement('dl');
    for (const [label, value] of [
      ['Pickup',values.pickup + (values.pickupPostal?' · '+values.pickupPostal:'')],
      ['Destination',values.destination + (values.destinationPostal?' · '+values.destinationPostal:'')],
      ['When',when], ['Service',values.service==='Local ride'?'':values.service],
      ['Pickup instructions',values.pickupDetails]
    ]) {
      if (!value) continue;
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      rows.append(dt,dd);
    }
    const signIn = document.createElement('a');
    signIn.className = 'btn blue';
    signIn.textContent = 'Sign in to continue';
    const returnPath = location.pathname + '?resume=ride#ride-planner';
    signIn.href = '/account/?'+new URLSearchParams({next:returnPath});
    signIn.addEventListener('click',event=>{
      try {
        sessionStorage.setItem(draftKey, JSON.stringify({
          route, savedAt:Date.now(), fields:Object.fromEntries(new FormData(form))
        }));
      } catch {
        event.preventDefault();
        status.textContent = 'Your browser couldn’t save the draft for sign-in. Sign in from the menu, then return to the planner.';
      }
    });
    signIn.hidden = true;
    async function submitRequest() {
      if (busy) return;
      busy = true;
      submit.disabled = true;
      back.disabled = true;
      status.textContent = 'Sending your request…';
      try {
        const result = await send(values);
        if (result.signIn) {
          status.textContent = result.verify
            ? 'Verify your email in My Account before sending this request.'
            : 'Sign in to send your request and keep the reference in your account.';
          signIn.textContent = result.verify?'Open My Account':'Sign in to continue';
          signIn.hidden = false;
          submit.hidden = true;
          signIn.focus();
          return;
        }
        title.textContent = 'Request received';
        const next = paragraph('ED’S is reviewing your fare and driver availability. Your booking is confirmed once ED’S confirms a driver and pickup.');
        const pay = document.createElement('a');
        pay.href = '/pay/?'+new URLSearchParams({kind:'trip',ref:result.id});
        pay.textContent = 'Check fare and payment status';
        form.reset();
        updateSchedule();
        review.replaceChildren(title,paragraph('Your reference is '+result.id+'.'),next,pay,
          action('Plan another trip',openForm,'btn outline-account'));
        status.textContent = '';
        title.focus();
      } catch {
        status.textContent = 'Your request couldn’t be sent. Your details are still here. Try again or call ED’S.';
      } finally {
        busy = false;
        submit.disabled = false;
        back.disabled = false;
      }
    }
    form.hidden = true;
    review.hidden = false;
    review.replaceChildren(title,rows);
    const price=paragraph(isRide&&configured?'Checking your fare estimate…':'ED’S will check your route and fare, including applicable fees and GST.');
    price.setAttribute('role','status');
    review.append(price);
    if(isRide&&configured){
      estimate(values).then(result=>{
        if(!price.isConnected)return;
        if(result.mode==='outside'){
          price.textContent='ED’S offers passenger rides within Alberta.';
          submit.disabled=true;
          return;
        }
        if(Number.isSafeInteger(result.totalCents)){
          const label=result.mode==='from'?'Fares start at':'Estimated fare';
          price.textContent=`${label} ${cad.format(result.totalCents/100)} including GST and applicable fees. ED’S will verify the route before confirming.`;
        }else price.textContent='Request a quote. ED’S will verify your Alberta route and confirm the fare.';
      }).catch(()=>{
        if(price.isConnected) price.textContent='Fare estimates are unavailable right now. ED’S will verify the route and confirm the fare.';
      });
    }
    if (configured) {
      review.append(paragraph('Sign in before sending so you can find your request and reference in My Account.'),submit,signIn);
    } else {
      const call = document.createElement('p');
      call.innerHTML = 'Online booking is unavailable here. Call or text ED’S at '+phone+
        (isRide?' to check your fare and request a ride.':' to check the price and request a delivery.');
      review.append(call);
    }
    review.append(back);
    title.focus();
  }

  updateSchedule();
  form.addEventListener('change',event=>{
    if (event.target.name==='mode') updateSchedule();
  });
  for (const input of fields) input.addEventListener('input',()=>setError(input,''));
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const values = readRequest();
    if (values) reviewRequest(values);
  });

  if (params.get('resume')==='ride') {
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey));
      sessionStorage.removeItem(draftKey);
      if (draft?.route!==route || Date.now()-draft.savedAt>draftLifetime) return;
      for (const [key,value] of Object.entries(draft.fields)) {
        if (form.elements[key] && typeof value==='string') form.elements[key].value = value;
      }
      updateSchedule();
      const values = readRequest();
      if (values) reviewRequest(values);
    } catch {}
  }
}
