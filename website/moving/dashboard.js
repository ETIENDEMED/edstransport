import {cardLink,contactLinks,escapeHtml as e,validId} from './api.js';
import {formatMovingDay} from '../ride-planner.js';

export const moveStatus={
  requested:'Requested',pending_quote:'Pending quote',quoted:'Quote received',confirmed:'Confirmed',
  in_progress:'In progress',completed:'Completed',cancelled:'Cancelled'
};
const canEdit=status=>['requested','pending_quote','quoted'].includes(status);
const formatDate=timestamp=>timestamp?.toDate?.().toLocaleString('en-CA',{timeZone:'America/Edmonton',dateStyle:'medium',timeStyle:'short'})||'';
const money=cents=>new Intl.NumberFormat('en-CA',{style:'currency',currency:'CAD'}).format(cents/100);
const limit=20;

export async function mountMyMoves(root,api,user,isCurrent){
  const {db,store}=api;
  const owned=db.collection(store,'movingRequests');
  const draftRef=db.collection(store,'customers',user.uid,'movingDrafts');
  const rows=[];
  let cursor, more=true;
  const button=(selector,action)=>{
    root.querySelectorAll(selector).forEach(control=>control.addEventListener('click',()=>action(control)));
  };
  const status=text=>{const out=root.querySelector('[data-moves-message]');if(isCurrent()&&out) out.textContent=text;};
  const draftRows=(await db.getDocsFromServer(db.query(draftRef,db.orderBy('updatedAt','desc'),db.limit(25)))).docs;
  if(!isCurrent())return;

  function move(id){return rows.find(item=>item.id===id);}
  function card({id,data}){
    const edit='/moving/'+(data.kind==='quote'?'quote':'book')+'/?edit='+encodeURIComponent(id);
    return `<article class="moving-record"><h3>${e(data.serviceName||'Moving service')}</h3>
      <p>${e(moveStatus[data.status]||'Requested')} · ${e(formatMovingDay(data.movingDay)||'Date pending')}</p>
      <p>${e(data.pickup)} to ${e(data.destination)}</p><p>Reference ${e(id)}</p>
      <details data-move="${e(id)}"><summary>Booking details and updates</summary><div data-details></div></details>
      <div class="moving-actions">${canEdit(data.status)?`${cardLink(edit,'Edit request',true)}<button type="button" class="btn moving-secondary" data-cancel="${e(id)}">Cancel request</button>`:''}</div></article>`;
  }
  function paintList(){
    const all=root.querySelector('[data-moves-list]');
    const groups=[
      ['Quote requests',m=>['pending_quote','quoted'].includes(m.status)],
      ['Upcoming and active moves',m=>['requested','confirmed','in_progress'].includes(m.status)],
      ['Completed moves',m=>m.status==='completed'],
      ['Cancelled moves',m=>m.status==='cancelled']
    ];
    all.innerHTML=rows.length?groups.map(([title,filter])=>{
      const records=rows.filter(item=>filter(item.data));
      return records.length?`<section><h3>${title}</h3>${records.map(card).join('')}</section>`:'';
    }).join(''):'<p>No moving requests yet.</p>';
    root.querySelector('[data-more]').hidden=!more;
    for(const details of all.querySelectorAll('[data-move]')){
      details.addEventListener('toggle',()=>{if(details.open&&!details.dataset.loaded)void loadDetails(details);});
    }
    button('[data-cancel]',async control=>{
      const id=control.dataset.cancel;
      if(!isCurrent()||!window.confirm('Cancel this moving request?'))return;
      control.disabled=true;
      try{
        const result=await api.call('updateMovingBooking',{id,status:'cancelled'});
        if(!isCurrent())return;
        move(id).data.status=result.status;
        paintList();
        status('Moving request cancelled.');
      }catch(error){status(error?.message||'Couldn’t cancel the request.');}
      finally{control.disabled=false;}
    });
  }
  async function loadDetails(details){
    const id=details.dataset.move;
    if(!validId(id))return;
    const item=move(id);
    if(!item)return;
    const out=details.querySelector('[data-details]');
    out.textContent='Loading details…';
    const ref=db.doc(store,'movingRequests',id);
    try{
      const [stops,history,quote,documents,support]=await Promise.all([
        db.getDocsFromServer(db.query(db.collection(ref,'stops'),db.orderBy('position'),db.limit(5))),
        db.getDocsFromServer(db.query(db.collection(ref,'history'),db.orderBy('createdAt','desc'),db.limit(25))),
        db.getDocFromServer(db.doc(ref,'quotes','request')),
        db.getDocsFromServer(db.query(db.collection(ref,'documents'),db.limit(25))),
        db.getDocsFromServer(db.query(db.collection(ref,'support'),db.orderBy('createdAt','desc'),db.limit(25)))
      ]);
      if(!isCurrent()||!details.isConnected)return;
      const v=item.data, price=quote.data();
      const checkout=price?.version&&price.amountCents>0&&['confirmed','in_progress','completed'].includes(v.status);
      const listed=(docs,render,empty)=>docs.length?`<ul>${docs.map(render).join('')}</ul>`:`<p>${empty}</p>`;
      out.innerHTML=`<p>${e(v.preferredTime||'Time to be confirmed')} · ${e(v.propertySize||'')}</p>
        <p>${e(v.pickupDetails||'')}</p>${v.instructions?`<p>${e(v.instructions)}</p>`:''}
        ${stops.size?'<h4>Additional stops</h4>'+listed(stops.docs,s=>`<li>${e(s.data().address)} ${e(s.data().notes)}</li>`,''):''}
        ${Number.isInteger(price?.totalCents)?`<p>Quoted total ${e(money(price.totalCents))} including ${e(money(price.taxCents))} tax.</p>`:
          Number.isInteger(price?.amountCents)?`<p>Quote ${e(money(price.amountCents))}</p>`:
          Number.isInteger(v.estimate?.totalCents)?`<p>Estimated total ${e(money(v.estimate.totalCents))} including GST. ED’S will send the final price.</p>`:''}
        ${checkout?cardLink('/pay/?kind=moving&ref='+encodeURIComponent(id),'Review agreement and payment'):''}
        <h4>Status history</h4>${listed(history.docs,s=>`<li>${e(moveStatus[s.data().status]||s.data().status)} · ${e(formatDate(s.data().createdAt))}</li>`,'No additional updates yet.')}
        <h4>Moving documents</h4>${listed(documents.docs,s=>`<li><button type="button" class="btn moving-secondary" data-download="${e(s.id)}">${e(s.data().name)}</button></li>`,'No moving documents yet.')}
        <h4>Customer support</h4>${listed(support.docs,s=>`<li>${e(s.data().message)} · ${e(s.data().status)}</li>`,'No support requests yet.')}
        <form data-support><label>Ask about this move<textarea name="message" required maxlength="1000" rows="2"></textarea></label><button class="btn blue" type="submit">Send support request</button></form>`;
      details.dataset.loaded='true';
      for(const control of out.querySelectorAll('[data-download]')){
        control.addEventListener('click',async ()=>{
          const entry=documents.docs.find(doc=>doc.id===control.dataset.download);
          if(!entry||!validId(entry.id))return;
          control.disabled=true;
          try{
            const blob=await api.download('moving-documents/'+id+'/'+entry.id);
            if(!isCurrent())return;
            const url=URL.createObjectURL(blob);
            const download=document.createElement('a');
            download.href=url;download.download=entry.data().name;download.click();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
          }catch{status('Couldn’t download the document. Contact ED’S for help.');}
          finally{control.disabled=false;}
        });
      }
      let supportId;
      out.querySelector('[data-support]').addEventListener('submit',async event=>{
        event.preventDefault();
        if(!isCurrent())return;
        const form=event.currentTarget;
        const submit=form.querySelector('button');
        if(submit.disabled)return;
        const message=form.elements.message.value.trim();
        if(!message)return;
        if(supportId?.message!==message) supportId={message,id:crypto.randomUUID()};
        submit.disabled=true;
        try{
          await api.call('requestMovingSupport',{id,supportId:supportId.id,message});
          status('Support request sent.');
          await loadDetails(details);
        }catch{status('Couldn’t send the message. Your text is still here.');}
        finally{submit.disabled=false;}
      });
    }catch {if(isCurrent()) out.textContent='Couldn’t load details. Close and reopen this section to retry.';}
  }
  async function load(){
    const controls=[db.where('customerId','==',user.uid),db.orderBy('createdAt','desc'),db.limit(limit)];
    if(cursor)controls.push(db.startAfter(cursor));
    const snapshot=await db.getDocsFromServer(db.query(owned,...controls));
    if(!isCurrent())return;
    for(const record of snapshot.docs) rows.push({id:record.id,data:record.data()});
    cursor=snapshot.docs.at(-1)||cursor;
    more=snapshot.size===limit;
    paintList();
  }
  root.innerHTML=`<div class="moving-dashboard">
    <h2>My Moves</h2><div class="moving-actions">${cardLink('/moving/book/','Book a move')}${cardLink('/moving/quote/','Get a free quote',true)}</div>
    <section class="moving-section"><h3>Draft requests</h3>${draftRows.length?draftRows.map(record=>{
      const d=record.data();
      const path=d.form?.kind==='quote'?'quote':'book';
      return `<article class="moving-record"><h4>${e(d.form?.movingDay||'Moving draft')}</h4><p>${e(d.form?.pickup||'Pickup address pending')}</p>
        ${cardLink('/moving/'+path+'/?draft='+encodeURIComponent(record.id),'Resume draft',true)}</article>`;
    }).join(''):'<p>No saved drafts.</p>'}</section>
    <p data-moves-message class="moving-status" role="status"></p><div data-moves-list></div>
    <button class="btn moving-secondary" data-more hidden>Load older moves</button>
    <p class="moving-hint">For help with an email request, contact ED’S. ${contactLinks}</p></div>`;
  button('[data-more]',async control=>{
    if(control.disabled)return;
    control.disabled=true;
    try{await load();}catch{status('Couldn’t load more moves. Try again.');}
    finally{control.disabled=false;}
  });
  await load();
}
