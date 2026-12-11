import {mountCommerce} from '../admin/moving/commerce.js';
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
let api, expected, watchingAuth;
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
const fleetStates={available:'Available',maintenance:'Maintenance',inactive:'Inactive'};
const unitLabel=item=>item.reference?item.label+' · '+item.reference:item.label;

function fleetEditor(item={}){
  const selected=(values,value)=>Object.entries(values).map(([key,label])=>
    `<option value="${key}" ${value===key?'selected':''}>${label}</option>`).join('');
  return `<details class="moving-record"><summary>${item.id?e(unitLabel(item))+' · '+e(fleetStates[item.status]):'Add fleet item'}</summary>
    <form data-fleet>
      <label>Item ID<input name="id" value="${e(item.id)}" maxlength="60" pattern="[a-z0-9]+(-[a-z0-9]+)*" ${item.id?'readonly':'required'}></label>
      ${text('label','Item name',item.label,90,true)}${text('reference','Plate or asset number',item.reference,60)}
      <label>Item type<select name="kind" ${item.id?'disabled':''}>${selected({vehicle:'Vehicle',equipment:'Equipment'},item.kind)}</select></label>
      <label>Fleet status<select name="status">${selected(fleetStates,item.status)}</select></label>
      ${item.id?`<p>Open moving reservations: ${e(item.reservedCount||0)}</p>`:''}
      <button type="submit" class="btn blue">Save fleet item</button>
    </form></details>`;
}

function assignmentEditor(id,current,drivers,fleet){
  const approved=drivers.filter(item=>item.active || current?.moverIds.includes(item.id));
  const vehicles=fleet.filter(item=>item.kind==='vehicle' && (item.status==='available'||item.id===current?.vehicleId));
  const equipment=fleet.filter(item=>item.kind==='equipment' && (item.status==='available'||current?.equipmentIds.includes(item.id)));
  return `<details><summary>${current?'Edit crew and fleet assignment':'Assign crew and fleet'}</summary>
    <form data-assignment="${e(id)}" data-version="${current?.version||0}">
      <p>Selected crew and fleet are reserved for this moving day in Alberta.</p>
      <fieldset><legend>Crew members</legend>${approved.map(item=>
        `<label><input type="checkbox" name="mover" value="${e(item.id)}" ${current?.moverIds.includes(item.id)?'checked':''}>
          ${e(item.name||item.id)}${item.active?'':' (inactive)'}</label>`).join('')||'<p>No approved driver accounts available.</p>'}
      </fieldset>
      <label>Vehicle<select name="vehicle"><option value="">No vehicle required</option>${vehicles.map(item=>
        `<option value="${e(item.id)}" ${item.id===current?.vehicleId?'selected':''}>${e(unitLabel(item))}</option>`).join('')}</select></label>
      <fieldset><legend>Equipment</legend>${equipment.map(item=>
        `<label><input type="checkbox" name="equipment" value="${e(item.id)}" ${current?.equipmentIds.includes(item.id)?'checked':''}>
          ${e(unitLabel(item))}</label>`).join('')||'<p>No available equipment.</p>'}
      </fieldset>
      <button type="submit" class="btn blue" ${approved.length?'':'disabled'}>Save assignment</button>
    </form></details>`;
}

async function readDirectory(db,store,name){
  const groups=[];
  let after;
  do{
    const query=db.query(db.collection(store,name),db.orderBy(db.documentId()),...(after?[db.startAfter(after)]:[]),db.limit(50));
    const page=await db.getDocsFromServer(query);
    groups.push(...page.docs.map(doc=>({id:doc.id,...doc.data()})));
    after=page.size===50?page.docs.at(-1):undefined;
  }while(after && enabled());
  return groups;
}

function moveCard(doc,assignment,drivers,fleet){
  const data=doc.data(), options=next[data.status]||[];
  return `<article class="moving-record"><h3>${e(data.serviceName||'Moving service')}</h3>
    <p>${e(data.movingDay)} · ${e(data.preferredTime||'Time pending')} · ${e(moveStatus[data.status]||data.status)}</p>
    <p>${e(data.pickup)} to ${e(data.destination)}</p><p>${e(data.pickupDetails)}</p>
    <p>${e(data.contactName)} ${e(data.contact)}</p><p>Reference ${e(doc.id)}</p>
    ${data.estimate?`<p>Automated estimate CA$${e((data.estimate.totalCents/100).toFixed(2))} including GST</p>`:''}
    <details data-info="${e(doc.id)}"><summary>Access, stops and support</summary><div></div></details>
    ${data.status==='confirmed'?assignmentEditor(doc.id,assignment,drivers,fleet):''}
    ${options.length?`<form data-update="${e(doc.id)}"><label>Next status<select name="status">${options.map(status=>`<option value="${status}">${moveStatus[status]}</option>`).join('')}</select></label>
    ${options.includes('quoted')?`<label>Quote subtotal in CAD<input name="amount" type="number" min="0" max="1000000" step="0.01"></label>
    <label>Tax rate (%)<input name="tax" type="number" min="0" max="20" step="0.01" value="5"></label>`:''}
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
  if(!watchingAuth){
    watchingAuth=api.auth.onAuthStateChanged(user=>{
      if(user?.uid!==expected) root.textContent='Your dispatch session changed. Sign in again to continue.';
    });
  }
  const {claims}=await current.getIdTokenResult();
  if(!enabled()||(!claims.driverAdmin&&!claims.dispatcher)){root.textContent='A dispatch account is required.';return;}
  const {db,store}=api;
  const [catalog,records,drivers,fleet]=await Promise.all([
    loadCatalog(api),db.getDocsFromServer(db.query(db.collection(store,'movingRequests'),db.orderBy('createdAt','desc'),db.limit(25))),
    readDirectory(db,store,'drivers'),readDirectory(db,store,'movingFleet')
  ]);
  const confirmed=records.docs.filter(doc=>doc.get('status')==='confirmed').map(doc=>doc.id);
  const assignments=confirmed.length?await db.getDocsFromServer(db.query(
    db.collection(store,'movingAssignments'),db.where(db.documentId(),'in',confirmed),db.limit(25)
  )):null;
  if(!enabled())return;
  const assigned=new Map(assignments?.docs.map(doc=>[doc.id,doc.data()]));
  root.innerHTML=`<div class="moving-admin"><p role="status"></p>
    <h2>Recent moving requests</h2>${records.size?records.docs.map(doc=>moveCard(doc,assigned.get(doc.id),drivers,fleet)).join(''):'<p>No moving requests.</p>'}
    ${claims.driverAdmin?`<div id="moving-commerce-admin"></div><h2>Fleet and equipment</h2>${fleetEditor()}${fleet.map(fleetEditor).join('')}
      <h2>Moving catalog</h2>${Object.entries(catalogSections).map(([key])=>catalogEditor(key,catalog[key]||[])).join('')}`:''}</div>`;
  if(claims.driverAdmin){
    const commerce=root.querySelector('#moving-commerce-admin');
    mountCommerce(commerce,api,catalog,bindForm,feedback,enabled).catch(()=>{
      if(enabled()&&commerce.isConnected) commerce.textContent='Couldn’t load moving prices, capacity and agreements.';
    });
  }
  for(const form of root.querySelectorAll('[data-fleet]')){
    bindForm(form,async data=>{
      await api.call('saveMovingAsset',{
        id:data.get('id'),label:data.get('label'),reference:data.get('reference'),
        kind:form.elements.kind.value,status:data.get('status')
      });
      await show();
      feedback('Fleet item saved.');
    });
  }
  for(const form of root.querySelectorAll('[data-assignment]')){
    bindForm(form,async data=>{
      await api.call('assignMovingCrew',{
        id:form.dataset.assignment,expectedVersion:Number(form.dataset.version),
        moverIds:data.getAll('mover'),vehicleId:data.get('vehicle'),equipmentIds:data.getAll('equipment')
      });
      await show();
      feedback('Crew and fleet assignment saved.');
    });
  }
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
      await api.call('updateMovingBooking',{id:form.dataset.update,status,...(status==='quoted'?{quoteCents:Math.round(Number(amount)*100),taxBps:Math.round(Number(data.get('tax'))*100)}:{})});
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
