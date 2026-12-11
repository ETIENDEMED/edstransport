const {FieldValue} = require('firebase-admin/firestore');
const {onCall,HttpsError} = require('firebase-functions/v2/https');
const {zones,validZone,routeKey,zoneFor,outsideAlberta,priceRoute} = require('./ride-fares');

const fareSettings=db=>db.doc('paymentSettings/rideFares');
const policyRef=(db,from,to)=>db.doc('rideRoutePricing/'+routeKey(from,to));
const boundedCents=value=>Number.isSafeInteger(value)&&value>0&&value<=1000000;

async function loadRidePrice(db,from,to,tx) {
  if (!validZone(from)||!validZone(to)) return null;
  const ref=policyRef(db,from,to);
  const snapshot=tx?await tx.get(ref):await ref.get();
  return priceRoute(from,to,snapshot.data());
}

function uberRouteUrl(value) {
  try {
    const url=new URL(value);
    return url.protocol==='https:' && ['uber.com','www.uber.com'].includes(url.hostname) &&
      !url.username && !url.password && !url.port && url.pathname.includes('/r/routes/');
  } catch {
    return false;
  }
}

function ridePricing(db,region) {
  const estimateEdRide=onCall({region},async request=>{
    const {pickupPostal,destinationPostal,pickup,destination}=request.data||{};
    if ([pickup,destination].some(value=>value!==undefined&&(typeof value!=='string'||value.length>250)) ||
        [pickupPostal,destinationPostal].some(value=>value!==undefined&&(typeof value!=='string'||value.length>7))) {
      throw new HttpsError('invalid-argument','Check the pickup and destination details.');
    }
    if (outsideAlberta(pickup,pickupPostal)||outsideAlberta(destination,destinationPostal)) return {mode:'outside'};
    const mapping=(await fareSettings(db).get()).data()?.postalZones||{};
    const from=zoneFor(pickupPostal,pickup,mapping),to=zoneFor(destinationPostal,destination,mapping);
    const fare=await loadRidePrice(db,from,to);
    if(!fare||fare.mode==='quote') return {mode:'quote'};
    const {mode,routeBaseCents,redDeerPickupCents,regionalSurchargeCents,subtotalCents,taxCents,totalCents}=fare;
    return {mode,routeBaseCents,redDeerPickupCents,regionalSurchargeCents,subtotalCents,taxCents,totalCents};
  });

  const setEdRideRoutePricing=onCall({region},async request=>{
    if (!request.auth) throw new HttpsError('unauthenticated','Sign in to continue.');
    if (request.auth.token.paymentAdmin!==true) throw new HttpsError('permission-denied','Payments administrator access is required.');
    const {from,to,mode,minimumFareCents,fixedFareCents,benchmarkCents,checkedOn,reference,discountBps}=request.data||{};
    if (!validZone(from)||!validZone(to)||from==='other'||to==='other'||!['quote','market','fixed'].includes(mode)||
        !boundedCents(minimumFareCents) || (mode==='fixed'&&(!boundedCents(fixedFareCents)||fixedFareCents<minimumFareCents))) {
      throw new HttpsError('invalid-argument','Choose a route and enter a positive sustainable fare before GST.');
    }
    const mapping=(await fareSettings(db).get()).data()?.postalZones||{};
    const allowed=new Set([...zones,...Object.values(mapping)]);
    if (!allowed.has(from)||!allowed.has(to)) throw new HttpsError('failed-precondition','Map verified Alberta postal codes to both zones first.');
    const policy={from,to,mode,minimumFareCents};
    if (mode==='fixed') policy.fixedFareCents=fixedFareCents;
    if (mode==='market') {
      const checked=typeof checkedOn==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(checkedOn)?new Date(checkedOn+'T00:00:00Z'):null;
      if (!boundedCents(benchmarkCents)||!checked||!Number.isFinite(checked.getTime())||
          checked.toISOString().slice(0,10)!==checkedOn||checked.getTime()>Date.now() ||
          typeof reference!=='string'||reference.length>500||!uberRouteUrl(reference) ||
          !Number.isInteger(discountBps)||discountBps<1000||discountBps>1500) {
        throw new HttpsError('invalid-argument','Enter a dated comparable Uber route fare and a discount of 10% to 15%.');
      }
      Object.assign(policy,{benchmarkCents,checkedOn,reference,discountBps});
    }
    const current=priceRoute(from,to,undefined);
    if (current.mode==='fixed') throw new HttpsError('failed-precondition','This route uses a published Central Alberta fare.');
    const fees=current.redDeerPickupCents+current.regionalSurchargeCents;
    if (minimumFareCents<=fees) throw new HttpsError('invalid-argument','The sustainable minimum must cover all fees and a positive base fare.');
    await policyRef(db,from,to).set({...policy,updatedAt:FieldValue.serverTimestamp(),updatedBy:request.auth.uid});
    return {saved:true};
  });
  return {estimateEdRide,setEdRideRoutePricing};
}

module.exports={ridePricing,loadRidePrice};
