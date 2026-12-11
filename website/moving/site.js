import {pages,packages,vehicles,faqs,checklist,icons} from './content.js';
import {movingApi,loadCatalog,escapeHtml as e,cardLink,contactLinks} from './api.js';
import {mountMovingWizard} from './wizard.js';

const servicePages={residential:'residential',commercial:'commercial','long-distance':'long-distance','furniture-delivery':'furniture-delivery',packing:'packing',labour:'labour'};
const quote='/moving/quote/';
const book='/moving/book/';
const faqList=()=>`<div class="moving-faq">${faqs.map(([q,a])=>`<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>`;
const cards=(entries)=>`<div class="moving-grid">${entries.map(([name,body])=>`<article class="moving-card"><h3>${name}</h3><p>${body}</p></article>`).join('')}</div>`;
const section=(name,body,bg='')=>`<section class="moving-section ${bg}"><div class="wrap"><h2>${name}</h2>${body}</div></section>`;
const support=()=>`<p>Call or email ED’S for moving support. ${contactLinks}</p>`;
const areas=(catalog)=>`<ul class="moving-areas">${catalog.areas.filter(x=>x.active).map(x=>`<li><strong>${e(x.name)}</strong>${x.boundary?`<p>${e(x.boundary)}</p>`:''}${x.postalCodes?.length?`<p>Postal codes ${e(x.postalCodes.join(', '))}</p>`:''}</li>`).join('')}</ul>`;
const destinations=(catalog)=>catalog.destinations?.some(x=>x.active)?
  `<h3>Long-distance destinations</h3>${areas({areas:catalog.destinations})}`:
  '<p>For long-distance moves, send both addresses so ED’S can review the route.</p>';
const siteNav=()=>`<nav class="moving-nav" aria-label="Moving services"><div class="wrap">
  <a href="/moving/">Moving &amp; Logistics</a><a href="/moving/areas/">Service areas</a>
  <a href="/moving/packages/">Packages</a><a href="/moving/track/">Track my move</a>
  <a href="/moving/contact/">Support</a>
</div></nav>`;

function landing(catalog){
  const services=catalog.services.filter(x=>x.active);
  return `<section class="moving-hero"><div class="wrap moving-hero-layout"><div>
    <p class="moving-kicker">People Helping People</p>
    <h1>ED’S Moving <span>&amp; Logistics</span></h1>
    <p>Plan your move in Central Alberta. Share what you’re moving and where it needs to go. We’ll review the details and confirm availability.</p>
    <div class="moving-actions">${cardLink(quote,'Get a free quote')}${cardLink(book,'Book your move',true)}</div>
    </div><img class="moving-hero-photo" src="/moving/moving-hero.webp" width="1200" height="800" alt="Moving crew loading a box into a truck" fetchpriority="high"></div></section>
    ${siteNav()}
    ${section('Explore moving services',`<div class="moving-grid">${services.map(item=>`<a class="moving-card moving-service" href="${servicePages[item.id]?'/moving/'+servicePages[item.id]+'/':book+'?service='+encodeURIComponent(item.id)}"><span class="moving-icon" aria-hidden="true">${icons[item.icon]||icons.box}</span><h3>${e(item.name)}</h3><p>${e(item.description)}</p></a>`).join('')}</div>`)}
    ${section('How to book your move',cards([
      ['Share your plans','Choose a service, date and time window. Add your addresses, items and access details.'],
      ['Review your quote','ED’S checks the crew, vehicle and route, then contacts you with availability and price.'],
      ['Confirm your booking','Agree to the date and price with ED’S. Get ready using the moving checklist.']
    ])+`<p class="moving-links"><a href="/moving/checklist/">Moving checklist</a> <a href="/moving/track/">Track my move</a></p>`,'moving-pale')}
    ${section('Moving vehicle options',cards(vehicles))}
    ${section('Moving packages',cards(packages),'moving-pale')}
    ${section('Where we move',areas(catalog)+destinations(catalog)+`<p class="moving-links"><a href="/moving/areas/">View service areas</a></p>`)}
    ${section('Frequently asked questions',faqList(),'moving-pale')}
    ${section('Contact ED’S',support()+`<p class="moving-links"><a href="/moving/careers/">Moving crew opportunities</a><a href="/book/">Request a ride</a><a href="/delivery/">Other delivery services</a></p>`)}`;
}

function detail(page,catalog){
  const [title,heading,lead,service]=pages[page];
  let body='';
  if(service) body=`<div class="moving-actions">${cardLink(quote+'?service='+service,'Get a free quote')}${cardLink(book+'?service='+service,'Book your move',true)}</div>`;
  if(page==='packages') body=cards(packages)+`<div class="moving-actions">${cardLink(quote,'Get a free quote')}</div>`;
  if(page==='areas') body=areas(catalog)+destinations(catalog);
  if(page==='checklist') body=`<ul class="moving-checklist">${checklist.map(text=>`<li><label><input type="checkbox"> ${text}</label></li>`).join('')}</ul>`;
  if(page==='faq') body=faqList();
  if(page==='contact') body=support();
  if(page==='careers') body='<p>Send your introduction and availability to ED’S.</p><a class="btn blue" href="mailto:edwinanu@yahoo.ca?subject=Moving%20crew%20opportunities">Email ED’S about crew work</a>';
  if(page==='track') body=cardLink('/account/?view=moves','Open My Moves')+`<p class="moving-hint">For requests sent by email, contact ED’S directly. ${contactLinks}</p>`;
  return `${siteNav()}<section class="moving-subhero"><div class="wrap"><p class="moving-kicker">ED’S Moving &amp; Logistics</p><h1>${title}</h1><p>${lead}</p></div></section>
    <section class="moving-section"><div class="wrap ${page==='book'||page==='quote'?'moving-wizard-wrap':''}"><h2>${heading}</h2>
    ${page==='book'||page==='quote'?'<div id="moving-wizard"></div>':body}</div></section>`;
}

export async function mountMovingSite(main){
  const page=location.pathname.split('/').filter(Boolean)[1];
  main.classList.add('moving-site');
  main.innerHTML='<div class="wrap moving-section"><p role="status">Loading Moving &amp; Logistics…</p></div>';
  try{
    const api=await movingApi().catch(()=>null);
    const catalog=await loadCatalog(api);
    document.title=(pages[page]?.[0]||'Moving & Logistics')+' | ED’S Transport & Delivery';
    main.innerHTML=!page?landing(catalog):pages[page]?detail(page,catalog):`<div class="wrap moving-section"><h1>Moving page unavailable</h1>${cardLink('/moving/','Explore moving services')}</div>`;
    if(page==='book'||page==='quote') await mountMovingWizard(main.querySelector('#moving-wizard'),api,catalog,page==='quote'?'quote':'booking');
  }catch{
    main.innerHTML=`<div class="wrap moving-section"><h1>Moving &amp; Logistics</h1><p>Couldn’t load the moving service options. Refresh the page or contact ED’S.</p>${support()}</div>`;
  }
}
