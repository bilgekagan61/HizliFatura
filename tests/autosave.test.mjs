// Ardışık düzenlemelerde otomatik kaydetme isteklerinin tutarlı işlemesini sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAutosave } from '../public/js/autosave.js';

function timers() {
  const jobs = new Map();
  let nextId = 0;
  return {
    setTimer: (callback) => { jobs.set(++nextId, callback); return nextId; },
    clearTimer: (id) => jobs.delete(id),
    fire() { const copy = [...jobs.values()]; jobs.clear(); copy.forEach((callback) => callback()); },
  };
}
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test('autosave publishes pending, saving and saved states after debouncing', async () => {
  const clock = timers();
  let calls = 0;
  const states = [];
  const firm = {};
  const service = createAutosave(async (value) => { calls++; return value; }, clock);
  service.schedule(firm, null, (state) => states.push(state.status));
  service.schedule(firm, null, (state) => states.push(state.status));
  assert.equal(calls, 0);
  clock.fire();
  await flush();
  assert.equal(calls, 1);
  assert.deepEqual(states, ['pending', 'pending', 'saving', 'saved']);
});

test('autosave serializes writes when a firm is edited while creation is in flight', async () => {
  const clock = timers();
  let finishCreate;
  const create = new Promise((resolve) => { finishCreate = resolve; });
  const calls = [];
  const firm = { key: 'draft', title: 'Old' };
  const service = createAutosave(async (value) => {
    calls.push({ id: value.id, title: value.title });
    if (calls.length === 1) { await create; value.id = '1'; value.key = '1'; }
    return value;
  }, clock);
  service.schedule(firm);
  clock.fire();
  firm.title = 'New';
  service.schedule(firm);
  clock.fire();
  assert.equal(calls.length, 1);
  finishCreate();
  await flush();
  assert.deepEqual(calls, [{ id: undefined, title: 'Old' }, { id: '1', title: 'New' }]);
  assert.equal(service.status(firm).status, 'saved');
});

test('incomplete firms stay unsaved and failed requests can be retried', async () => {
  const clock = timers();
  let mode = 'incomplete';
  const firm = {};
  const service = createAutosave(async () => {
    if (mode === 'incomplete') return null;
    if (mode === 'error') throw new Error('offline');
    return firm;
  }, clock);
  service.schedule(firm); clock.fire(); await flush();
  assert.equal(service.status(firm).status, 'incomplete');
  mode = 'error';
  service.schedule(firm); clock.fire(); await flush();
  assert.equal(service.status(firm).status, 'error');
  assert.equal(service.status(firm).message, 'offline');
  mode = 'saved';
  service.schedule(firm); clock.fire(); await flush();
  assert.equal(service.status(firm).status, 'saved');
});
