import test from 'node:test';
import assert from 'node:assert/strict';
import { isModerationHidden, canonicalReportPath, validReportId, hasBlockedUid } from '../services/moderationContract.ts';
import { parseDeletionTicket, isRecentDeletionAuth } from '../services/accountDeletionContract.ts';

test('moderation respects historical absence, hides explicit pending/blocked markers', () => {
  assert.equal(isModerationHidden({}),false);
  for (const value of [{moderationStatus:'publié'},{status:'active'},{moderationStatus:'approved'}]) assert.equal(isModerationHidden(value),false);
  for (const value of [{status:'masqué'},{status:'à vérifier'},{moderationStatus:'hidden'},
    {moderationStatus:'unexpected'},{status:'publié',moderationStatus:'pending'},{hidden:true},{deleted:true}]) assert.equal(isModerationHidden(value),true);
});
test('report paths exact: only public media collections; no arbitrary private or admin paths', () => {
  for(const valid of ['users/a/performances/p','user/a/publication/p','reportage/r','users/a/publication/p/comments/x','reportage/r/comments/c/replies/r1']) assert.equal(canonicalReportPath(valid),valid);
  for(const invalid of ['users/a/private/contact','users/a','users/a/publication/p/comments/x/other/y','reportage/r/replies/r1','reports/1','reportage/a/../b','/reportage/a','conversations/a/messages/b']) assert.equal(canonicalReportPath(invalid),null);
  assert.equal(validReportId('a_B-1'),'a_B-1');assert.equal(validReportId('../x'),null);
});
test('blocking is exact UID membership, not substring', () => {
  assert.equal(hasBlockedUid(['alice'],'alice'),true);
  assert.equal(hasBlockedUid(['alice2'],'alice'),false);
  assert.equal(hasBlockedUid('alice','alice'),false);
});
test('request status requires owner/source, and generic closed ticket is not proof of deletion', () => {
  const valid = { userId:'fixture-alice',source:'account-deletion',status:'ouvert' };
  assert.equal(parseDeletionTicket(valid,'fixture-alice'),'submitted');
  assert.equal(parseDeletionTicket({...valid,status:'processing'},'fixture-alice'),'processing');
  assert.equal(parseDeletionTicket({...valid,status:'closed'},'fixture-alice'),'attention');
  assert.equal(parseDeletionTicket({...valid,status:'deleted'},'fixture-alice'),'attention');
  assert.equal(parseDeletionTicket({...valid,status:'deleted',erasureVerified:true,authDeletionVerified:true,completionNoticeVerified:true,completionReceiptId:'receipt-fixture'},'fixture-alice'),'completed');
  assert.throws(()=>parseDeletionTicket(valid,'fixture-bob'));assert.throws(()=>parseDeletionTicket({...valid,source:'other'},'fixture-alice'));
});
test('fresh user reauthentication only; missing/old/future rejected', () => {
  const now = Date.parse('2026-12-27T23:00:00Z');
  assert.equal(isRecentDeletionAuth('2026-12-27T22:55:00Z',now),true);
  assert.equal(isRecentDeletionAuth('2026-12-27T22:44:59Z',now),false);
  assert.equal(isRecentDeletionAuth('2026-12-27T23:01:01Z',now),false);
  assert.equal(isRecentDeletionAuth('bad',now),false);
});
