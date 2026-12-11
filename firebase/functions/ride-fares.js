const zones=['springbrook','penhold','gasoline-alley','red-deer-north','red-deer-south','innisfail','blackfalds','lacombe','yyc','yeg','other'];
const postalPattern=/^[T][0-9][ABCEGHJ-NPRSTV-Z][0-9][ABCEGHJ-NPRSTV-Z][0-9]$/i;
const embeddedPostal=/\b(T[0-9][ABCEGHJ-NPRSTV-Z])[ -]?([0-9][ABCEGHJ-NPRSTV-Z][0-9])\b/gi;
const pair=(a,b)=>[a,b].sort().join('|');
const routes=new Map([
  ['springbrook','penhold',700],['springbrook','gasoline-alley',700],
  ['red-deer-north','red-deer-north',1000],['red-deer-south','red-deer-south',1000],['red-deer-north','red-deer-south',1500],
  ['springbrook','red-deer-south',1500],['springbrook','red-deer-north',2000],
  ['penhold','red-deer-south',2000],['penhold','red-deer-north',2500]
].map(([a,b,price])=>[pair(a,b),{price,minimum:false}]));
const redDeer=zone=>zone==='red-deer-north'||zone==='red-deer-south';
const outOfTown=new Set(['innisfail','blackfalds','lacombe']);
function normalizePostal(value){
  const normalized=typeof value==='string'?value.replace(/[ -]/g,'').toUpperCase():'';
  return postalPattern.test(normalized)?normalized:null;
}
function zoneFor(postal,address,mapping){
  const provided=normalizePostal(postal);
  const embedded=[...new Set([...String(address||'').matchAll(embeddedPostal)].map(match=>(match[1]+match[2]).toUpperCase()))];
  if(embedded.length>1||(provided&&embedded.length&&embedded[0]!==provided)) return null;
  const code=provided||embedded[0];
  if(!code) return null;
  const zone=mapping[code]??mapping[code.slice(0,3)];
  return validZone(zone)?zone:null;
}
function routeFare(from,to){
  if(!validZone(from)||!validZone(to)) return null;
  const redDeerPickupCents=redDeer(from)&&redDeer(to)?200:0;
  const regionalSurchargeCents=outOfTown.has(from)||outOfTown.has(to)?500:0;
  const fixed=routes.get(pair(from,to));
  const regionalMinimum=(from==='springbrook'&&to==='innisfail')||(from==='innisfail'&&to==='springbrook')
    ||(redDeer(from)&&outOfTown.has(to))||(redDeer(to)&&outOfTown.has(from));
  const airportMinimum=['yyc','yeg'].includes(from)||['yyc','yeg'].includes(to);
  const rate=fixed||(regionalMinimum?{price:2500,minimum:true}:airportMinimum?{price:17500,minimum:true}:null);
  return {from,to,routeBaseCents:rate?.price??null,minimum:rate?.minimum??false,redDeerPickupCents,regionalSurchargeCents};
}

const zonePattern=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const canadianPostal=/\b([ABCEGHJ-NPRSTV-Z][0-9][ABCEGHJ-NPRSTV-Z])[ -]?([0-9][ABCEGHJ-NPRSTV-Z][0-9])\b/gi;
const outsideProvince=/(?:,\s*|\s+)(?:BC|SK|MB|ON|QC|NB|NS|PE|NL|NT|NU|YT|British Columbia|Saskatchewan|Manitoba|Ontario|Quebec|New Brunswick|Nova Scotia|Prince Edward Island|Newfoundland(?: and Labrador)?|Northwest Territories|Nunavut|Yukon|United States|USA)(?:\s+[A-Z][0-9][A-Z][ -]?[0-9][A-Z][0-9])?(?:,?\s*Canada)?\s*$/i;

const rideCommissionBps=2000;
const rideGst=cents=>Math.round(cents/20);
const validZone=value=>typeof value==='string' && value.length<=48 && zonePattern.test(value);
function normalizeZonePostal(value) {
  const raw=typeof value==='string'?value.trim().toUpperCase():'';
  return /^T[0-9][ABCEGHJ-NPRSTV-Z]$/.test(raw)?raw:normalizePostal(raw);
}
const routeKey=(from,to)=>[from,to].sort().join('__');

function outsideAlberta(address,postal) {
  const suffix=String(address||'').trim();
  const codes=[...suffix.matchAll(canadianPostal)].map(match=>(match[1]+match[2]).toUpperCase());
  const typed=typeof postal==='string'?postal.trim().replace(/[ -]/g,'').toUpperCase():'';
  if (typed) codes.push(typed);
  return codes.some(code=>/^[ABCEGHJ-NPRSTV-Z][0-9][ABCEGHJ-NPRSTV-Z][0-9][ABCEGHJ-NPRSTV-Z][0-9]$/.test(code)&&code[0]!=='T') ||
    outsideProvince.test(suffix);
}

function verifiedAlbertaRide(trip) {
  return trip?.rideCoverage?.province==='AB' && !!normalizePostal(trip.rideCoverage.pickupPostal) &&
    !!normalizePostal(trip.rideCoverage.destinationPostal) &&
    !outsideAlberta(trip.pickup,trip.pickupPostal) && !outsideAlberta(trip.destination,trip.destinationPostal);
}

function priceRoute(from,to,policy,today=new Date()) {
  const legacy=routeFare(from,to);
  if (!legacy) return null;
  const {redDeerPickupCents,regionalSurchargeCents}=legacy;
  const fees=redDeerPickupCents+regionalSurchargeCents;
  const floor=Math.max(legacy.routeBaseCents===null?0:legacy.routeBaseCents+fees,policy?.minimumFareCents||0);
  const money=(mode,subtotalCents)=>({
    ...legacy,mode,routeBaseCents:subtotalCents-fees,minimum:mode==='from',minimumSubtotalCents:floor,
    subtotalCents,taxCents:rideGst(subtotalCents),totalCents:subtotalCents+rideGst(subtotalCents)
  });
  if (legacy.routeBaseCents!==null&&!legacy.minimum) return money('fixed',legacy.routeBaseCents+fees);
  if (policy?.mode==='fixed') return money('fixed',Math.max(floor,policy.fixedFareCents,fees+1));
  const age=(Date.parse(today.toISOString().slice(0,10))-Date.parse(policy?.checkedOn))/86400000;
  if (policy?.mode==='market' && age>=0 && age<=30 && policy.benchmarkCents>0) {
    const target=Math.floor(policy.benchmarkCents*(10000-policy.discountBps)/10000);
    // Find the largest whole-cent subtotal whose GST-inclusive total stays within the target.
    const rounded=Math.floor(target*20/21);
    const subtotal=rounded+1+rideGst(rounded+1)<=target?rounded+1:rounded;
    return money('estimate',Math.max(floor,subtotal,fees+1));
  }
  return floor>0 ? money('from',Math.max(floor,fees+1)) : {...legacy,mode:'quote',minimumSubtotalCents:0};
}

module.exports={zones,normalizePostal,zoneFor,routeFare,validZone,normalizeZonePostal,routeKey,outsideAlberta,verifiedAlbertaRide,priceRoute,rideCommissionBps,rideGst};
