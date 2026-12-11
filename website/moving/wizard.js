import {escapeHtml as e,contactLinks,movingDayNow,validId,propertySizes} from './api.js';

const steps=['Moving service','Addresses and stops','Preferred date and time','Property type and size','Access and parking','Additional services','Contact and instructions','Review and submit'];
const types=['House','Apartment or condo','Office or commercial space','Storage unit','Other'];
const timeWindows=['Flexible','Morning','Afternoon','Evening'];
const sessionKey='eds-moving-wizard';
const email='edwinanu@yahoo.ca';

function input(name,label,value='',attrs='required maxlength="250"'){
  return `<label>${label}<input name="${name}" value="${e(value)}" ${attrs}></label>`;
}
function notes(name,label,value='',max=600,required=false){
  return `<label>${label}<textarea name="${name}" rows="3" maxlength="${max}" ${required?'required':''}>${e(value)}</textarea></label>`;
}
function select(name,label,values,selected,blank='Choose an option'){
  return `<label>${label}<select name="${name}" required>${blank?`<option value="">${blank}</option>`:''}
    ${values.map(option=>{
      const [id,name]=Array.isArray(option)?option:[option,option];
      return `<option value="${e(id)}" ${selected===id?'selected':''}>${e(name)}</option>`;
    }).join('')}</select></label>`;
}
function showStatus(root,message){root.querySelector('.moving-status').textContent=message;}
function updateSession(draft){try {sessionStorage.setItem(sessionKey,JSON.stringify(draft));return true;}catch{return false;}}

export async function mountMovingWizard(root,api,catalog,kind){
  const params=new URLSearchParams(location.search);
  const user=await api?.user().catch(()=>null);
  const id=params.get('draft')||params.get('edit');
  const editing=Boolean(params.get('edit')&&validId(id));
  let requestId=validId(id)?id:crypto.randomUUID();
  const serviceOptions=catalog.services.filter(item=>item.active).map(({id,name})=>[id,name]);
  const addonOptions=catalog.addons.filter(item=>item.active);
  const initial={kind,serviceId:params.get('service')||'',pickup:'',destination:'',stops:[],movingDay:'',
    preferredTime:'Flexible',propertyType:'',propertySize:'',access:{floors:0,staircases:0,elevator:'Unknown',
      parking:'Unknown',distance:'Unknown',restrictions:''},addonIds:[],contactName:'',contact:'',pickupDetails:'',instructions:''};
  let data={...initial};
  let step=0;
  let busy=false;
  let restored=false;

  if(params.has('resume')){
    try{
      const draft=JSON.parse(sessionStorage.getItem(sessionKey));
      if(draft && Date.now()-draft.savedAt<2*3600000 && (!draft.uid || draft.uid===user?.uid)){
        requestId=draft.id;
        data={...initial,...draft.form};
        step=draft.step;
        restored=true;
      }
    }catch{}
  }
  if(!restored && user && validId(id)){
    const {db,store}=api;
    try{
      if(editing){
        const ref=db.doc(store,'movingRequests',id);
        const record=(await db.getDocFromServer(ref)).data();
        if(!record||record.customerId!==user.uid||!['requested','pending_quote','quoted'].includes(record.status)) throw Error();
        const stops=await db.getDocsFromServer(db.query(db.collection(ref,'stops'),db.orderBy('position'),db.limit(5)));
        data={...initial,...Object.fromEntries(Object.keys(initial).filter(key=>Object.hasOwn(record,key)).map(key=>[key,record[key]])),revision:record.revision,
          stops:stops.docs.map(doc=>({address:doc.data().address,notes:doc.data().notes}))};
      }else{
        const draft=(await db.getDocFromServer(db.doc(store,'customers',user.uid,'movingDrafts',id))).data();
        if(!draft) throw Error();
        data={...initial,...draft.form};
        step=draft.step;
      }
    }catch{
      root.innerHTML='<p role="status">This moving request is unavailable.</p><a class="btn blue" href="/account/?view=moves">Open My Moves</a>';
      return;
    }
  }else if(!restored&&validId(id)&&!user){
    const search=new URLSearchParams({next:location.pathname+location.search});
    root.innerHTML=`<p>Sign in to open your moving request.</p><a class="btn blue" href="/account/?${search}">Sign in</a>`;
    return;
  }

  function detailRows(){
    const access=data.access;
    return [
      ['Request',data.kind==='quote'?'Free quote':'Moving booking request'],
      ['Service',serviceOptions.find(([id])=>id===data.serviceId)?.[1]],
      ['Pickup',data.pickup],['Destination',data.destination],
      ...data.stops.map((stop,i)=>['Stop '+(i+1),[stop.address,stop.notes].filter(Boolean).join(' · ')]),
      ['Date and time',[data.movingDay,data.preferredTime,'Alberta time'].filter(Boolean).join(' · ')],
      ['Property',[data.propertyType,data.propertySize].filter(Boolean).join(' · ')],
      ['Access',`${access.floors} floors · ${access.staircases} staircases · Elevator ${access.elevator} · Parking ${access.parking} · Distance ${access.distance}`],
      ['Access restrictions',access.restrictions],
      ['Additional services',data.addonIds.map(id=>addonOptions.find(item=>item.id===id)?.name).filter(Boolean).join(', ')||'None'],
      ['Contact',data.contactName+' · '+data.contact],
      ['Items to move',data.pickupDetails],['Special instructions',data.instructions]
    ].filter(([,value])=>value);
  }
  function body(){
    switch(step){
      case 0:return select('serviceId','Moving service',serviceOptions,data.serviceId);
      case 1:return input('pickup','Pickup street address and community',data.pickup,'required minlength="6" maxlength="250" autocomplete="off"')+
        input('destination','Destination street address and community',data.destination,'required minlength="6" maxlength="250" autocomplete="off"')+
        data.stops.map((stop,i)=>`<div class="moving-stop">${input('stop'+i,'Stop '+(i+1)+' address',stop.address,'required minlength="6" maxlength="250"')}${input('note'+i,'Stop '+(i+1)+' instructions (optional)',stop.notes,'maxlength="160"')}<button type="button" data-remove="${i}" class="btn moving-secondary">Remove stop ${i+1}</button></div>`).join('')+
        (data.stops.length<5?'<button type="button" class="btn moving-secondary" data-add>Add a stop</button>':'');
      case 2:{
        const today=movingDayNow();
        return `<div class="moving-pair">${input('movingDay','Preferred moving date',data.movingDay,`type="date" min="${today}" ${data.serviceId==='same-day'?`max="${today}"`:''} required`)}
          ${select('preferredTime','Preferred time in Alberta',timeWindows,data.preferredTime,'')}</div><p class="moving-hint" data-availability role="status"></p>`;
      }
      case 3:return `<div class="moving-pair">${select('propertyType','Property type',types,data.propertyType)}
        ${select('propertySize','Property size',propertySizes,data.propertySize)}</div>`;
      case 4:return `<div class="moving-pair">
        ${input('floors','Floors to climb',data.access.floors,'type="number" min="0" max="200" required')}
        ${input('staircases','Number of staircases',data.access.staircases,'type="number" min="0" max="200" required')}
        ${select('elevator','Elevator availability',['Unknown','Available','Unavailable'],data.access.elevator,'')}
        ${select('parking','Parking availability',['Unknown','Available','Restricted','Unavailable'],data.access.parking,'')}
        </div>${select('distance','Distance from parking to entrance',['Unknown','Under 25 m','25 to 50 m','Over 50 m'],data.access.distance,'')}
        ${notes('restrictions','Access restrictions (optional)',data.access.restrictions,400)}`;
      case 5:return `<fieldset><legend>Choose any extras you need</legend>${addonOptions.map(a=>`<label><input type="checkbox" name="addonIds" value="${e(a.id)}" ${data.addonIds.includes(a.id)?'checked':''}> ${e(a.name)}</label>`).join('')||'<p>No additional services are available.</p>'}</fieldset>`;
      case 6:return input('contactName','Your name',data.contactName,'required maxlength="100" autocomplete="name"')+
        input('contact','Phone or email',data.contact,'required maxlength="120" autocomplete="off"')+
        notes('pickupDetails','What are you moving?',data.pickupDetails,600,true)+notes('instructions','Special instructions (optional)',data.instructions);
      default:return `<dl class="moving-review">${detailRows().map(([label,value])=>`<dt>${e(label)}</dt><dd>${e(value)}</dd>`).join('')}</dl>
        <p class="moving-hint">ED’S will review your request and confirm availability and pricing with you.</p>`;
    }
  }
  function persistStep(form){
    const f=new FormData(form);
    const value=key=>String(f.get(key)||'');
    if(step===0) data.serviceId=value('serviceId');
    if(step===1){
      data.pickup=value('pickup');data.destination=value('destination');
      data.stops=data.stops.map((_,i)=>({address:value('stop'+i),notes:value('note'+i)}));
    }
    if(step===2){data.movingDay=value('movingDay');data.preferredTime=value('preferredTime');}
    if(step===3){data.propertyType=value('propertyType');data.propertySize=value('propertySize');}
    if(step===4) data.access={floors:Number(value('floors')),staircases:Number(value('staircases')),
      elevator:value('elevator'),parking:value('parking'),distance:value('distance'),restrictions:value('restrictions')};
    if(step===5) data.addonIds=f.getAll('addonIds');
    if(step===6) for(const key of ['contactName','contact','pickupDetails','instructions']) data[key]=value(key);
  }
  function validateStep(form){
    for(const field of form.querySelectorAll('input,select,textarea')) field.setCustomValidity('');
    if(step===1) for(const field of form.querySelectorAll('input[required]')){
      if(field.value.trim().length<6||!/[\p{L}]/u.test(field.value)) field.setCustomValidity('Enter a street address or named location and community.');
    }
    if(step===6){
      const contact=form.elements.contact.value.trim();
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)&&!/^(?:\+?1)?\d{10}$/.test(contact.replace(/[ ().-]/g,''))){
        form.elements.contact.setCustomValidity('Enter a valid email or a Canadian phone number.');
      }
      for(const key of ['contactName','pickupDetails']) if(!form.elements[key].value.trim()) form.elements[key].setCustomValidity('Complete this field.');
    }
    return form.reportValidity();
  }
  function draft(){
    return {id:requestId,form:data,step,uid:user?.uid,savedAt:Date.now()};
  }
  function resumePath(){
    return location.pathname+'?'+new URLSearchParams({resume:'move',...(editing?{edit:requestId}:{})});
  }
  async function saveDraft(){
    const saved=updateSession(draft());
    if(user&&!editing){
      const {db,store}=api;
      try{
        await db.setDoc(db.doc(store,'customers',user.uid,'movingDrafts',requestId),{form:data,step,updatedAt:db.serverTimestamp()});
        showStatus(root,'Draft saved to My Moves.');return;
      }catch{}
    }
    showStatus(root,saved?'Draft saved in this tab. Use Resume draft when you return.':'Your browser could not save this draft.');
  }
  function render(focus=false){
    let saved=false;
    try {saved=Boolean(sessionStorage.getItem(sessionKey));}catch{}
    const last=step===7;
    const emailBody=last&&!api?detailRows().map(([name,value])=>name+': '+value).join('\r\n'):'';
    const emailUrl='mailto:'+email+'?subject='+encodeURIComponent('ED’S moving '+data.kind+' request for '+data.movingDay)+'&body='+encodeURIComponent(emailBody);
    const submit=last&&!api
      ? `<a class="btn blue" href="${e(emailUrl)}">Email request</a>`
      : `<button class="btn blue" type="submit">${last?'Submit request':'Continue'}</button>`;
    root.innerHTML=`<form class="moving-wizard" novalidate>
      <p class="moving-step-label">Step ${step+1} of ${steps.length}</p>
      <progress value="${step+1}" max="${steps.length}" aria-label="Moving request progress"></progress>
      <h3 tabindex="-1">${steps[step]}</h3>
      ${body()}
      ${last&&!api?`<p class="moving-hint">Send the draft from your email app or contact ED’S. ${contactLinks}</p>`:''}
      <div class="moving-actions">${step?'<button type="button" class="btn moving-secondary" data-back>Back</button>':''}
        ${submit}
        ${!editing?'<button type="button" class="btn moving-secondary" data-save>Save draft</button>':''}
        ${saved&&step===0?'<button type="button" class="btn moving-secondary" data-resume>Resume draft</button>':''}
      </div><p class="moving-status" role="status"></p></form>`;
    const form=root.querySelector('form');
    const availability=form.querySelector('[data-availability]');
    if(availability){
      const date=form.elements.movingDay;
      const check=async()=>{
        const selected=date.value;
        availability.textContent='';
        if(!selected||!date.validity.valid)return;
        if(!api){
          availability.textContent='ED’S will check availability when you send your request.';
          return;
        }
        availability.textContent='Checking availability…';
        try{
          const result=await api.call('checkMovingDay',{day:selected});
          if(!form.isConnected||date.value!==selected)return;
          availability.textContent={
            available:'There is room on this date. ED’S will confirm your booking.',
            full:'This date is full. Choose another date or ask ED’S about options.',
            by_request:'Availability on this date is reviewed by dispatch.'
          }[result.status]||'Availability will be checked by dispatch.';
        }catch{
          if(form.isConnected&&date.value===selected) availability.textContent='Availability will be checked by dispatch.';
        }
      };
      date.addEventListener('change',check);
      void check();
    }
    if(focus) form.querySelector('h3').focus();
    form.addEventListener('input',event=>event.target.setCustomValidity?.(''));
    form.querySelector('[data-back]')?.addEventListener('click',()=>{persistStep(form);step--;render(true);});
    form.querySelector('[data-save]')?.addEventListener('click',async event=>{
      persistStep(form);
      event.target.disabled=true;
      try{await saveDraft();}finally{event.target.disabled=false;}
    });
    form.querySelector('[data-resume]')?.addEventListener('click',()=>location.assign(resumePath()));
    form.querySelector('[data-add]')?.addEventListener('click',()=>{persistStep(form);data.stops.push({address:'',notes:''});render();formStopFocus();});
    for(const button of form.querySelectorAll('[data-remove]')){
      button.addEventListener('click',()=>{persistStep(form);data.stops.splice(Number(button.dataset.remove),1);render(true);});
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(busy||!validateStep(form))return;
      persistStep(form);
      if(!last){step++;render(true);return;}
      if(!api)return;
      if(!user){
        if(!updateSession(draft())){showStatus(root,'Your browser could not save this request. Contact ED’S for help.');return;}
        location.assign('/account/?'+new URLSearchParams({next:resumePath()}));
        return;
      }
      busy=true;
      const button=form.querySelector('button[type=submit]');
      button.disabled=true;
      showStatus(root,'Sending your moving request…');
      try{
        const active=await api.user();
        if(active?.uid!==user.uid) throw Error('Sign in again to submit.');
        const result=await api.call('submitMovingBooking',{...data,id:requestId});
        const {db,store}=api;
        await db.deleteDoc(db.doc(store,'customers',user.uid,'movingDrafts',requestId)).catch(()=>{});
        try{sessionStorage.removeItem(sessionKey);}catch{}
        root.innerHTML=`<section class="moving-wizard"><h3 tabindex="-1">Moving request received</h3><p>Reference ${e(result.id)}</p>${result.estimate?`<p>Estimated total including GST: CA$${e((result.estimate.totalCents/100).toFixed(2))}</p>`:''}<p>ED’S will contact you with the final price and booking confirmation.</p><div class="moving-actions"><a href="/account/?view=moves" class="btn blue">Open My Moves</a></div></section>`;
        root.querySelector('h3').focus();
      }catch(error){
        showStatus(root,error?.code?.startsWith('functions/')&&error.code!=='functions/internal'?error.message:'Couldn’t send your moving request. Your details are here. Try again.');
      }finally{button.disabled=false;busy=false;}
    });
  }
  function formStopFocus(){root.querySelector('input[name="stop'+(data.stops.length-1)+'"]')?.focus();}
  render();
}
