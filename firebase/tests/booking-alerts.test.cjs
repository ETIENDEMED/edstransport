const assert = require('node:assert/strict');
const {test} = require('node:test');
const {sendBookingAlerts} = require('../functions/booking-alerts');

const configuration = JSON.stringify({
  twilioAccountSid:'AC'+'0'.repeat(32),
  twilioKeySid:'SK'+'0'.repeat(32),
  twilioKeySecret:'test-secret',
  smsFrom:'+14035550101',
  smsTo:'+14035550102',
  resendApiKey:'test-key',
  emailFrom:'alerts@example.test',
  emailTo:'dispatch@example.test'
});

function testStore() {
  const records = new Map();
  return {
    records,
    db:{
      collection:()=>({doc:()=>({collection:()=>({doc:channel=>({
        async create(data) {
          if (records.has(channel)) throw Object.assign(new Error('Already exists'),{code:6});
          records.set(channel,data);
        },
        async update(data) { records.set(channel,{...records.get(channel),...data}); },
        async delete() { records.delete(channel); }
      })})})})
    }
  };
}

test('sends only one alert per channel even when Firebase repeats the event',async () => {
  const {db,records} = testStore();
  const requests = [];
  const request = async (url,options) => {requests.push({url,options}); return {status:202,ok:true};};
  await Promise.all([
    sendBookingAlerts(db,'RIDE-1',configuration,request),
    sendBookingAlerts(db,'RIDE-1',configuration,request)
  ]);
  assert.equal(requests.length,2);
  const sms = requests.find(item=>item.url.startsWith('https://api.twilio.com/')).options.body;
  const email = JSON.parse(requests.find(item=>item.url.startsWith('https://api.resend.com/')).options.body);
  assert.equal(sms.get('To'),'+14035550102');
  assert.equal(sms.get('Body'),'New ED’S ride request. Reference RIDE-1. Open the ED’S dispatch dashboard to review it.');
  assert.deepEqual(email.to,['dispatch@example.test']);
  assert.equal(email.text,sms.get('Body'));
  assert.equal(records.get('sms').status,'accepted');
  assert.equal(records.get('email').status,'accepted');
});

test('retries only the channel that was rate limited',async () => {
  const {db,records} = testStore();
  const attempts = {sms:0,email:0};
  const request = async url => {
    const channel = url.includes('twilio.com')?'sms':'email';
    attempts[channel]++;
    return channel==='sms' && attempts.sms===1 ? {status:429,ok:false} : {status:202,ok:true};
  };
  await assert.rejects(sendBookingAlerts(db,'RIDE-2',configuration,request),/retry/);
  await sendBookingAlerts(db,'RIDE-2',configuration,request);
  assert.deepEqual(attempts,{sms:2,email:1});
  assert.equal(records.get('sms').status,'accepted');
});
