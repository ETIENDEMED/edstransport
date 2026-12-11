import {movingApi,loadCatalog,escapeHtml as e,validId} from './api.js';
import {moveStatus} from './dashboard.js';
import {icons} from './content.js';

const root=document.getElementById('moving-admin');
const catalogSections={services:'Moving services',areas:'Service areas',addons:'Additional services',destinations:'Long-distance destinations'};
const next={
  requested:['pending_quote','cancelled'],pending_quote:['quoted','cancelled'],quoted:['confirmed','pending_quote','cancelled'],
  confirmed:['in_progress','cancelled'],in_progress:['completed']
};
const fileTypes=['application/pdf','image/jpeg','image/png','image/webp'];
const feedback=message=>{const p=root.querySelector('[role=status]');if(p)p.textContent=message;};
let api, expected;
const enabled=()=>api.auth.currentUser?.uid===expected;

function text(name,label,value,max,required=false){
  return `<label>${label}<input name="${name}" value="${e(value)}" maxlength="${max}" ${required?'required':''}></label>`;
}
function catalogEditor(section,items){
  return `<details class="moving-record"><summary>${catalogSections[section]}</summary><form data-section="${section}">
  <label>Choose an item<select name="selected"><option value="">Add a new item</option>${items.map(item=>`<option value="${e(item.id)}">${e(item.name)}${item.active?'':' (inactive)'}</option>`).join('')}</select></label>
  <div data-fields></div><button type="submit" class="btn blue">Save item</button></form></details>`;
}
function itemFields(section,item={}){
  return `${text('id','Identifier',item.id,60,true)}${text('name','Name',item.name,90,true)}
    ${section==='services'?`<label>Description<textarea name="description" maxlength="220" required>${e(item.description)}</textarea></label>
      <label>Icon<select name="icon">${Object.entries(icons).map(([name,icon])=>`<option value="${name}" ${item.icon===name?'selected':''}>${icon} ${name}</option>`).join('')}</select></label>`:''}
    ${['areas','destinations'].includes(section)?text('boundary','Boundary description',item.boundary,250)+text('postalCodes','Postal codes or prefixes, separated by commas',(item.postalCodes||[]).join(', '),1000):''}
    <label><input type="checkbox" name="active" ${item.active!==false?'checked':''}> Active</label>`;
}
function moveCard(doc){
  const data=doc.data(), options=next[data.status]||[];
  return `<article class="moving-record"><h3>${e(data.serviceName||'Moving service')}</h3>
    <p>${e(data.movingDay)} · ${e(data.preferredTime||'Time pending')} · ${e(moveStatus[data.status]||data.status)}</p>
    <p>${e(data.pickup)} to ${e(data.destination)}</p><p>${e(data.pickupDetails)}</p>
    <p>${e(data.contactName)} ${e(data.contact)}</p><p>Reference ${e(doc.id)}</p>
    <details data-info="${e(doc.id)}"><summary>Access, stops and support</summary><div></div></details>
    ${options.length?`<form data-update="${e(doc.id)}"><label>Next status<select name="status">${options.map(status=>`<option value="${status}">${moveStatus[status]}</option>`).join('')}</select></label>
    <label>Quote in CAD<input name="amount" type="number" min="0" max="1000000" step="0.01"></label>
    <button class="btn blue" type="submit">Update status</button></form>`:''}
    <form data-document="${e(doc.id)}"><label>Share a PDF or image<input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" required></label><button class="btn moving-secondary" type="submit">Upload document</button></form></article>`;
}
function bindForm(form,action){
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const control=form.querySelector('button[type=submit]');
    if(!enabled()||control.disabled)return;
    control.disabled=true;
    try{await action(new FormData(form));}
    catch(error){feedback(error?.message||'Couldn’t save the change.');}
    finally{control.disabled=false;}
  });
}
async function show(){
  api=await movingApi();
  if(!api?.auth.currentUser){root.innerHTML='<p>Sign in with a dispatch or administrator account.</p><a class="btn blue" href="/admin/">Open dispatch sign-in</a>';return;}
  const current=api.auth.currentUser;
  expected=current.uid;
  const {claims}=await current.getIdTokenResult();
  if(!enabled()||(!claims.driverAdmin&&!claims.dispatcher)){root.textContent='A dispatch account is required.';return;}
  const {db,store}=api;
  const [catalog,records]=await Promise.all([loadCatalog(api),db.getDocsFromServer(db.query(db.collection(store,'movingRequests'),db.orderBy('createdAt','desc'),db.limit(25)))]);
  if(!enabled())return;
  root.innerHTML=`<div class="moving-admin"><p role="status"></p>
    <h2>Recent moving requests</h2>${records.size?records.docs.map(moveCard).join(''):'<p>No moving requests.</p>'}
    ${claims.driverAdmin?`<h2>Moving catalog</h2>${Object.entries(catalogSections).map(([key])=>catalogEditor(key,catalog[key]||[])).join('')}`:''}</div>`;
  for(const form of root.querySelectorAll('[data-section]')){
    const section=form.dataset.section;
    const selected=form.elements.selected;
    const fields=form.querySelector('[data-fields]');
    const update=()=>{
      fields.innerHTML=itemFields(section,catalog[section]?.find(item=>item.id===selected.value));
      if(selected.value)form.elements.id.readOnly=true;
    };
    selected.onchange=update;
    update();
    bindForm(form,async data=>{
      const item={id:data.get('id'),name:data.get('name'),active:data.has('active'),
        description:data.get('description'),icon:data.get('icon'),boundary:data.get('boundary'),
        postalCodes:String(data.get('postalCodes')||'').split(',').map(value=>value.trim()).filter(Boolean)};
      await api.call('saveMovingCatalog',{section,item});
      await show();
      feedback('Catalog item saved.');
    });
  }
  for(const form of root.querySelectorAll('[data-update]')){
    bindForm(form,async data=>{
      const status=data.get('status');
      const amount=data.get('amount');
      if(status==='quoted'&&!amount)throw Error('Enter the quote amount.');
      await api.call('updateMovingBooking',{id:form.dataset.update,status,...(status==='quoted'?{quoteCents:Math.round(Number(amount)*100)}:{})});
      await show();
      feedback('Moving request updated.');
    });
  }
  for(const details of root.querySelectorAll('[data-info]')){
    details.addEventListener('toggle',async()=>{
      const id=details.dataset.info;
      if(!details.open||!validId(id)||!enabled())return;
      const record=records.docs.find(doc=>doc.id===id).data();
      const ref=db.doc(store,'movingRequests',id);
      const panel=details.querySelector('div');
      try{
        const [stops,support]=await Promise.all(['stops','support'].map(name=>db.getDocsFromServer(db.query(db.collection(ref,name),db.limit(25)))));
        if(!enabled())return;
        panel.innerHTML=`<p>${e(record.propertyType)} · ${e(record.propertySize)}</p>
          <p>${e(record.instructions)}</p><p>${e(record.access?.restrictions)} · Parking ${e(record.access?.parking)} · Elevator ${e(record.access?.elevator)} · Distance ${e(record.access?.distance)}</p>
          <p>${e(record.access?.floors)} floors · ${e(record.access?.staircases)} staircases</p>
          <p>${e(record.addons?.join(', '))}</p><h4>Stops</h4>${stops.docs.map(doc=>`<p>${e(doc.data().address)} · ${e(doc.data().notes)}</p>`).join('')||'<p>No additional stops.</p>'}
          <h4>Support requests</h4>${support.docs.map(doc=>`<p>${e(doc.data().message)}</p>`).join('')||'<p>No support requests.</p>'}`;
      }catch{panel.textContent='Couldn’t load request details.';}
    });
  }
  for(const form of root.querySelectorAll('[data-document]')){
    let pending;
    bindForm(form,async data=>{
      const file=data.get('file'),move=form.dataset.document;
      if(!validId(move)||!fileTypes.includes(file?.type)||file.size<1||file.size>10485760)throw Error('Choose a PDF or image up to 10 MB.');
      if(pending?.file!==file)pending={file,id:crypto.randomUUID(),uploaded:false};
      if(!pending.uploaded){
        await api.upload('moving-documents/'+move+'/'+pending.id,file);
        pending.uploaded=true;
      }
      await db.setDoc(db.doc(store,'movingRequests',move,'documents',pending.id),{name:file.name.slice(0,120),createdAt:db.serverTimestamp()});
      pending=undefined;
      form.reset();
      feedback('Moving document uploaded.');
    });
  }
}

show().catch(()=>{root.textContent='Couldn’t load Moving Operations. Sign in to Dispatch and try again.';});
