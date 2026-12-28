import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isAccountDeletionTicket, deletionIntakeView, combineDeletionIntakes} from '../services/adminDeletionContract.mjs';

const request = (status, extra={}) => ({ source:'account-deletion', userId:'fixture', status, ...extra });
const id='account-deletion-fixture';

test('separate source and legacy prefix from general support', () => {
  assert.equal(isAccountDeletionTicket(id,'other'), true);
  assert.equal(isAccountDeletionTicket('different-id','account-deletion'), true);
  assert.equal(isAccountDeletionTicket('support','assistance'), false);
});
test('ordinary request only means received and verified consent not implied', () => {
  assert.deepEqual(deletionIntakeView(id,request('ouvert')), {id,state:'received'});
  assert.deepEqual(deletionIntakeView(id,request('processing')), {id,state:'processing'});
});
test('wrong owner, bad identifier, missing source and forged historical status all require review', () => {
  for (const [i,data] of [[id,request('ouvert',{userId:'different'})], ['different-id',request('ouvert')], [id,request('ouvert',{source:'support'})], [id,request('deleted',{erasureVerified:true,authDeletionVerified:true,completionNoticeVerified:true,completionReceiptId:'fixture'})], [id,request('closed')], [id,null]]) {
    assert.equal(deletionIntakeView(i,data).state,'attention');
  }
});
test('deduplicate query results and do not include identities or private fields in read projection', () => {
  const item={id,data:request('ouvert',{email:'fixture@example.invalid',completionReceiptId:'fake'})};
  const rows=combineDeletionIntakes([item,{id:'support',data:{source:'support'}}],[item]);
  assert.deepEqual(rows,[{id,state:'received'}]);
});
