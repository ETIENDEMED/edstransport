import {movingApi,escapeHtml as e,cardLink} from '../../moving/api.js';
import {moveStatus} from '../../moving/dashboard.js';

const root=document.getElementById('moving-jobs');
const notice=document.getElementById('moving-jobs-status');
const signIn=()=>cardLink('/driver/','Open Driver Portal');
let stopJobs;

function card(doc){
  const job=doc.data();
  const next={confirmed:'in_progress',in_progress:'completed'}[job.status];
  const maps='https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+
    encodeURIComponent((job.status==='in_progress'?job.destination:job.pickup)||'');
  const access=job.access||{};
  return `<article class="moving-record">
    <h3>${e(job.serviceName)}</h3>
    <p>${e(job.movingDay)} ${next?'· '+e(job.preferredTime):''} · ${e(moveStatus[job.status])}</p>
    ${next?`<p><strong>Pickup</strong> ${e(job.pickup)}</p><p><strong>Destination</strong> ${e(job.destination)}</p>
      ${job.items?`<p><strong>Items</strong> ${e(job.items)}</p>`:''}
      ${job.fleet?.length?`<p><strong>Fleet</strong> ${e(job.fleet.join(', '))}</p>`:''}
      <details><summary>Access, stops and instructions</summary>
        <p>${e(job.instructions)}</p>
        <p>${e(access.floors??0)} floors · ${e(access.staircases??0)} stairs · Parking ${e(access.parking||'Unknown')} · Elevator ${e(access.elevator||'Unknown')}</p>
        <p>${e(access.distance)} ${e(access.restrictions)}</p>
        ${job.stops?.length?`<ol>${job.stops.map(stop=>`<li>${e(stop.address)} ${e(stop.notes)}</li>`).join('')}</ol>`:'<p>No additional stops.</p>'}
      </details>
      <div class="moving-actions">
        <a class="btn moving-secondary" href="${e(maps)}" target="_blank" rel="noopener noreferrer">Open navigation</a>
        <button class="btn blue" type="button" data-move="${e(doc.id)}" data-next="${next}">
          ${next==='completed'?'Complete move':'Start move'}</button>
      </div>`:''}
  </article>`;
}

async function open(){
  const api=await movingApi();
  if(!api){
    root.innerHTML='<p>The mover portal is available on the connected staff site.</p>'+signIn();
    return;
  }
  const {auth,db,store}=api;
  api.auth.onAuthStateChanged(async current=>{
    stopJobs?.();
    stopJobs=undefined;
    notice.textContent='';
    root.innerHTML='<p>Checking your driver account…</p>';
    if(!current){
      root.innerHTML='<p>Sign in with your approved driver account to view assigned moves.</p>'+signIn();
      return;
    }
    const sameAccount=()=>auth.currentUser?.uid===current.uid;
    try{
      const driver=await db.getDocFromServer(db.doc(store,'drivers',current.uid));
      if(!sameAccount())return;
      if(driver.get('active')!==true){
        root.innerHTML='<p>Driver approval is required to view moving jobs.</p>'+signIn();
        return;
      }
      const base=db.collection(store,'drivers',current.uid,'movingJobs');
      const active=db.query(base,db.where('status','in',['confirmed','in_progress']),db.orderBy('movingDay'),db.limit(25));
      const history=db.query(base,db.where('status','in',['completed','cancelled']),db.orderBy('updatedAt','desc'),db.limit(10));
      const failure=()=>{
        if(!sameAccount())return;
        root.innerHTML='<p>Couldn’t load your moving jobs. Check your connection or sign in again.</p>'+signIn();
      };
      const lists={};
      const update=key=>snapshot=>{
        if(snapshot.metadata.fromCache||!sameAccount())return;
        lists[key]=snapshot.docs;
        if(!lists.active||!lists.history)return;
        root.innerHTML=`<h2>Assigned moves</h2>${lists.active.length?lists.active.map(card).join(''):'<p>No assigned moves.</p>'}
          <h2>Recent closed moves</h2>${lists.history.length?lists.history.map(card).join(''):'<p>No closed moves.</p>'}`;
      };
      const disconnect=[db.onSnapshot(active,{includeMetadataChanges:true},update('active'),failure),
        db.onSnapshot(history,{includeMetadataChanges:true},update('history'),failure)];
      stopJobs=()=>disconnect.forEach(stop=>stop());
      root.onclick=async event=>{
        const button=event.target.closest('[data-move]');
        if(!button||button.disabled||!sameAccount())return;
        button.disabled=true;
        try{
          await api.call('updateMovingBooking',{id:button.dataset.move,status:button.dataset.next});
          if(sameAccount())notice.textContent='Moving status updated.';
        }catch(error){
          if(sameAccount())notice.textContent=error?.message||'Couldn’t update the moving status.';
        }finally{
          button.disabled=false;
        }
      };
    }catch{
      if(sameAccount())root.innerHTML='<p>Couldn’t verify your driver account.</p>'+signIn();
    }
  });
}

open().catch(()=>{root.textContent='Couldn’t open the mover portal. Try again from the Driver Portal.';});
