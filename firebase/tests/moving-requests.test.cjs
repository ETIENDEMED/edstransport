const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {createMovingRequest} = require('../functions/moving-requests');

test('validates the Alberta date and keeps retries tied to the original customer and details',async()=>{
  const auth = {uid:'customer-a',token:{email_verified:true}};
  const now = new Date('2026-12-11T04:00:00Z');
  const request = {
    id:randomUUID(), movingDay:'2026-12-10', pickup:'Test pickup', destination:'Test destination',
    pickupDetails:'Five boxes',contact:'test@example.test'
  };
  let saved;
  const tx = {get:async()=>({exists:!!saved,data:()=>saved}),create:(ref,data)=>{saved=data;}};
  const db = {collection:name=>{
    assert.equal(name,'movingRequests');
    return {doc:id=>id};
  },runTransaction:operation=>operation(tx)};

  await assert.rejects(createMovingRequest(db,null,request,now),{code:'unauthenticated'});
  await assert.rejects(createMovingRequest(db,auth,{...request,movingDay:'2026-12-09'},now),{code:'invalid-argument'});
  await assert.rejects(createMovingRequest(db,auth,{...request,movingDay:'2027-02-29'},now),{code:'invalid-argument'});
  assert.deepEqual(await createMovingRequest(db,auth,request,now),{id:request.id});
  assert.equal(saved.customerId,auth.uid);
  assert.equal(saved.status,'requested');
  assert.deepEqual(await createMovingRequest(db,auth,request,new Date('2026-12-12')),{id:request.id});
  await assert.rejects(createMovingRequest(db,{...auth,uid:'customer-b'},request,now),{code:'already-exists'});
  await assert.rejects(createMovingRequest(db,auth,{...request,contact:'other@example.test'},now),{code:'already-exists'});
});
