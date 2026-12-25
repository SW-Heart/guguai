import test from 'node:test';
import assert from 'node:assert/strict';
import { collapseDraftGroups, draftsOf, isDraftGroup } from '../public/features/generation/draft-groups.js';
import { typesMidjourneyDraft } from '../public/state/midjourney.js';
import { midjourneyQuantity } from '../lib/midjourney-models.mjs';

const group = (groupId, statuses) => statuses.map((status, index) => ({ id:`${groupId}-${index}`, draftGroupId:groupId, midjourneyOutputIndex:index, status }));

test('the drafts of one job become one record in the place of the first', () => {
  const [a0, a1, a2] = group('a', ['completed', 'completed', 'completed']);
  const list = collapseDraftGroups([{ id:'x' }, a2, a0, { id:'y' }, a1]);
  assert.deepEqual(list.map(item => item.id), ['x', 'drafts-a', 'y']);
  assert.deepEqual(list[1].draftMembers.map(item => item.id), ['a-0', 'a-1', 'a-2']);
  assert.deepEqual(list.map(isDraftGroup), [false, true, false]);
  const plain = [{ id:'x' }];
  assert.equal(collapseDraftGroups(plain), plain);
});

test('a group being made or failed shows one ordinary card', () => {
  assert.deepEqual(collapseDraftGroups(group('a', ['running', 'queued', 'queued'])).map(item => [item.id, isDraftGroup(item)]), [['a-0', false]]);
  assert.deepEqual(collapseDraftGroups(group('a', ['failed', 'failed'])).map(item => [item.id, isDraftGroup(item)]), [['a-0', false]]);
  assert.deepEqual(draftsOf([...group('a', ['completed', 'completed']).reverse(), { id:'x' }], 'a').map(item => item.id), ['a-0', 'a-1']);
  assert.deepEqual(draftsOf([{ id:'x' }], undefined), []);
});

test('a draft group counts as 24 and may still be asked for as 4', () => {
  assert.deepEqual([4, 8, 24, 48, 12, 'x'].map(value => midjourneyQuantity(value, true)), [24, 48, 24, 48, 0, 0]);
  assert.deepEqual([4, 8, 24, 48].map(value => midjourneyQuantity(value, false)), [4, 8, 0, 0]);
  for (const text of ['a cat --draft', '—draft', 'a --draft --ar 1:1']) assert.equal(typesMidjourneyDraft(text), true, text);
  for (const text of ['a draft', '--drafts', 'x--draft']) assert.equal(typesMidjourneyDraft(text), false, text);
});
