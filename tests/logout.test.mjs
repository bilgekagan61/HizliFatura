// Oturum kapatma sırasında istemci davranışını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { logout } from '../public/js/common.js';

test('logout warns on failure and redirects only after a confirmed retry', async (t) => {
  const redirects = [];
  const messages = [];
  const toast = {
    replaceChildren(message) { messages.push(message.textContent); },
    classList: { add() {} },
  };
  globalThis.location = { replace: (url) => redirects.push(url) };
  globalThis.document = {
    querySelector: (selector) => selector === '#toast' ? toast : null,
    createElement: () => ({ setAttribute() {}, addEventListener() {} }),
  };
  t.after(() => {
    delete globalThis.location;
    delete globalThis.document;
  });

  const request = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  await logout();
  request.mock.mockImplementation(async () => Response.json({ error: 'unavailable' }, { status: 503 }));
  await logout();
  request.mock.mockImplementation(async () => new Response('invalid response'));
  await logout();
  assert.deepEqual(redirects, []);
  assert.equal(messages.length, 3);
  for (const message of messages) assert.match(message, /Oturumunuz hâlâ açık olabilir.*tekrar deneyin/);

  request.mock.mockImplementation(async () => Response.json({ ok: true }));
  await logout();
  assert.deepEqual(redirects, ['login.html']);
  assert.equal(messages.length, 3);
});
