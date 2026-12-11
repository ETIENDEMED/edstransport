const {logger} = require('firebase-functions');

function alertSettings(raw) {
  let settings;
  try {
    settings = JSON.parse(raw);
  } catch {
    throw new Error('Booking alert settings must be valid JSON.');
  }
  const phone = /^\+[1-9]\d{7,14}$/;
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!settings || !/^AC[a-f0-9]{32}$/i.test(settings.twilioAccountSid) ||
      !/^SK[a-f0-9]{32}$/i.test(settings.twilioKeySid) ||
      !settings.twilioKeySecret || !phone.test(settings.smsFrom) || !phone.test(settings.smsTo) ||
      !settings.resendApiKey || !email.test(settings.emailFrom) || !email.test(settings.emailTo)) {
    throw new Error('Booking alert settings need valid senders, recipients and provider credentials.');
  }
  return settings;
}

async function deliver(ref, tripId, channel, send) {
  try {
    await ref.create({status:'sending', startedAt:new Date()});
  } catch (error) {
    if (error.code === 6) return; // Firestore ALREADY_EXISTS: another invocation claimed this channel.
    throw error;
  }
  let response;
  try {
    response = await send();
  } catch {
    await ref.update({status:'unverified', updatedAt:new Date()});
    logger.error('Booking alert delivery could not be verified.', {tripId,channel});
    return;
  }
  if (response.status === 429) {
    await ref.delete();
    throw new Error('Booking alert provider asked to retry.');
  }
  await ref.update({status:response.ok?'accepted':'rejected', httpStatus:response.status, updatedAt:new Date()});
  if (!response.ok) logger.error('Booking alert provider rejected a message.', {tripId,channel,httpStatus:response.status});
}

async function sendBookingAlerts(db, tripId, raw, request=fetch, service='ride') {
  const settings = alertSettings(raw);
  const title = `New ED’S ${service} request`;
  const message = `${title}. Reference ${tripId}. Open the ED’S dispatch dashboard to review it.`;
  const alertId = service==='ride'?tripId:`${service}-${tripId}`;
  const channels = db.collection('bookingAlerts').doc(alertId).collection('channels');
  const results = await Promise.allSettled([
    deliver(channels.doc('sms'),tripId,'sms',()=>request(
      `https://api.twilio.com/2010-04-01/Accounts/${settings.twilioAccountSid}/Messages.json`, {
        method:'POST',
        headers:{
          authorization:'Basic '+Buffer.from(settings.twilioKeySid+':'+settings.twilioKeySecret).toString('base64'),
          'content-type':'application/x-www-form-urlencoded'
        },
        body:new URLSearchParams({From:settings.smsFrom,To:settings.smsTo,Body:message}),
        signal:AbortSignal.timeout(10000)
      })),
    deliver(channels.doc('email'),tripId,'email',()=>request('https://api.resend.com/emails', {
      method:'POST',
      headers:{
        authorization:'Bearer '+settings.resendApiKey,
        'content-type':'application/json',
        'idempotency-key':`eds-${service}-${tripId}`
      },
      body:JSON.stringify({from:settings.emailFrom,to:[settings.emailTo],subject:title,text:message}),
      signal:AbortSignal.timeout(10000)
    }))
  ]);
  if (results.some(result=>result.status==='rejected')) throw new Error('Booking alert retry is required.');
}

module.exports = {sendBookingAlerts};
