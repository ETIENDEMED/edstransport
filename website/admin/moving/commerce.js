import {escapeHtml as e,movingDayNow,propertySizes} from '../../moving/api.js';

const priceInput=(name,value)=>`<input name="${e(name)}" type="number" min="0" max="1000000" step="0.01" value="${value==null?'':(value/100).toFixed(2)}">`;
const toCents=value=>Math.round(Number(value)*100);

export async function mountCommerce(root,api,catalog,bind,feedback,enabled){
  const {db,store}=api;
  const terms=(await db.getDocFromServer(db.doc(store,'movingSettings','agreement'))).data();
  if(!enabled()||!root.isConnected)return;
  root.innerHTML=`<section aria-labelledby="moving-commerce">
    <h2 id="moving-commerce">Prices, capacity and agreements</h2>
    <details class="moving-record"><summary>Daily booking capacity</summary>
      <form data-capacity>
        <label>Moving date<input name="day" type="date" min="${movingDayNow()}" required></label>
        <p data-day-info>Choose a date to see existing capacity. Use 0 to close the day.</p>
        <label>Maximum moves<input name="capacity" type="number" min="0" max="50" step="1" required></label>
        <button class="btn blue" type="submit">Publish capacity</button>
      </form>
    </details>
    <details class="moving-record"><summary>Estimate rates</summary>
      <form data-rates>
        <label for="moving-rate-service">Moving service</label>
        <select id="moving-rate-service" name="service" required><option value="">Choose a service</option>
          ${catalog.services.map(item=>`<option value="${e(item.id)}">${e(item.name)}</option>`).join('')}
        </select>
        <div data-rate-fields></div>
        <button class="btn blue" type="submit" disabled>Save estimate rates</button>
      </form>
    </details>
    <details class="moving-record"><summary>Customer agreement</summary>
      <form data-agreement>
        <p>Publish the approved terms customers must accept before paying. Earlier acceptances keep their original terms.</p>
        <label>Agreement title<input name="title" value="${e(terms?.title)}" maxlength="100" required></label>
        <label>Agreement text<textarea name="body" rows="8" maxlength="20000" required>${e(terms?.body)}</textarea></label>
        <button class="btn blue" type="submit">Publish agreement</button>
        <p data-version>${terms?'An agreement is published.':'No agreement has been published.'}</p>
      </form>
    </details>
  </section>`;

  const capacity=root.querySelector('[data-capacity]');
  const info=capacity.querySelector('[data-day-info]');
  const day=capacity.elements.day;
  const value=capacity.elements.capacity;
  day.onchange=async()=>{
    const selected=day.value;
    value.value='';
    if(!selected)return;
    info.textContent='Checking capacity…';
    try{
      const record=(await db.getDocFromServer(db.doc(store,'movingCapacity',selected))).data();
      if(day.value!==selected||!enabled())return;
      value.value=record?.capacity??'';
      info.textContent=record?`${record.reserved} of ${record.capacity} published places used.`:'No published capacity. Requests are reviewed by dispatch.';
    }catch{
      if(day.value===selected&&enabled()) info.textContent='Couldn’t check existing capacity.';
    }
  };
  bind(capacity,async data=>{
    const result=await api.call('saveMovingCapacity',{day:data.get('day'),capacity:Number(data.get('capacity'))});
    if(day.value===result.day&&enabled()) info.textContent=`${result.reserved} of ${data.get('capacity')} published places used.`;
    feedback('Daily capacity published.');
  });

  const rates=root.querySelector('[data-rates]');
  const service=rates.elements.service;
  const fields=rates.querySelector('[data-rate-fields]');
  const save=rates.querySelector('button');
  service.onchange=async()=>{
    const id=service.value;
    fields.textContent='';
    save.disabled=true;
    if(!id)return;
    try{
      const rate=(await db.getDocFromServer(db.doc(store,'movingRates',id))).data();
      if(service.value!==id||!enabled())return;
      fields.innerHTML=`<p>Enter CAD amounts before GST. Leave an option blank when it needs a manual estimate.</p>
        <label><input type="checkbox" name="active" ${rate?.active?'checked':''}> Offer automated estimates</label>
        <fieldset><legend>Base rate by property size</legend>${propertySizes.map(size=>`<label>${e(size)}${priceInput('base:'+size,rate?.baseBySize?.[size])}</label>`).join('')}</fieldset>
        <label>Fee per additional stop${priceInput('perStop',rate?.perStopCents??0)}</label>
        <fieldset><legend>Additional services</legend>${catalog.addons.filter(item=>item.active).map(item=>
          `<label>${e(item.name)}${priceInput('addon:'+item.id,rate?.addonCents?.[item.id])}</label>`).join('')}</fieldset>`;
      save.disabled=false;
    }catch{
      if(service.value===id&&enabled()) fields.textContent='Couldn’t load this service’s rates.';
    }
  };
  bind(rates,async data=>{
    const table=prefix=>Object.fromEntries([...data].filter(([key,value])=>key.startsWith(prefix)&&value!=='')
      .map(([key,value])=>[key.slice(prefix.length),toCents(value)]));
    await api.call('saveMovingRate',{id:data.get('service'),active:data.has('active'),baseBySize:table('base:'),
      perStopCents:toCents(data.get('perStop')),addonCents:table('addon:')});
    feedback('Estimate rates saved.');
  });

  const agreement=root.querySelector('[data-agreement]');
  bind(agreement,async data=>{
    await api.call('publishMovingAgreement',{title:data.get('title'),body:data.get('body')});
    if(enabled()) agreement.querySelector('[data-version]').textContent='The agreement is published.';
    feedback('Moving agreement published.');
  });
}
