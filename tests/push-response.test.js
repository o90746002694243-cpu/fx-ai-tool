const {test} = require('node:test');
const assert = require('node:assert/strict');
const {interpretPushResponse} = require('../netlify/functions/push-config');
const id = '3c90c3cc-0d44-4b50-8888-8dd25736052a';

test('accepts documented successful response with no recipients key', () => {
  assert.deepEqual(interpretPushResponse(true, {id, external_id:'ref'}), {accepted:true, partial:false, recipientCount:null});
});
test('does not treat a created notification with skipped subscriptions as failed', () => {
  assert.deepEqual(interpretPushResponse(true, {id, errors:{invalid_player_ids:['synthetic']}}), {accepted:true, partial:true, recipientCount:null});
});
test('retains a recipient count on older responses and warns on targeting warnings', () => {
  assert.deepEqual(interpretPushResponse(true, {id, recipients:1, warnings:{invalid_external_user_ids:'synthetic'}}), {accepted:true, partial:true, recipientCount:1});
});
test('rejects missing IDs, zero reachable audiences, and HTTP errors', () => {
  for (const payload of [null, {id:'', errors:['no subscribers']}, {recipients:1}, {id:'   '}, {id:7}]) {
    assert.equal(interpretPushResponse(true, payload).accepted, false);
  }
  assert.equal(interpretPushResponse(false, {id}).accepted, false);
});
test('empty error and warning containers are not partial failures', () => {
  assert.deepEqual(interpretPushResponse(true, {id, errors:{}, warnings:[]}), {accepted:true, partial:false, recipientCount:null});
});
