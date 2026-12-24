// Kullanıcıya gösterilen işlem geri bildirimlerinin kurallarını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toast, showNotice } from '../public/js/common.js';

function node() {
  const classes = new Set();
  return {
    children: [], textContent: '', hidden: true, listeners: {}, attributes: {},
    classList: { add: (value) => classes.add(value), remove: (value) => classes.delete(value), contains: (value) => classes.has(value) },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    replaceChildren(...children) { this.children = children; },
  };
}
function documentFixture(t) {
  const original = globalThis.document;
  const toastNode = node();
  globalThis.document = { querySelector: () => toastNode, createElement: node };
  t.after(() => {
    if (original === undefined) delete globalThis.document; else globalThis.document = original;
    clearTimeout(toast.timer);
    toast.timer = undefined;
  });
  return toastNode;
}

test('feedback stays visible until dismissed and renders messages as text', (t) => {
  const target = documentFixture(t);
  let timers = 0;
  t.mock.method(globalThis, 'setTimeout', () => { timers++; return 1; });
  toast('<b>Kaydedilemedi</b>');
  assert.equal(timers, 0);
  assert.equal(target.children[0].textContent, '<b>Kaydedilemedi</b>');
  assert.equal(target.classList.contains('is-visible'), true);
  target.children[1].listeners.click();
  assert.equal(target.classList.contains('is-visible'), false);
});

test('timed feedback only dismisses automatically when explicitly requested', (t) => {
  const target = documentFixture(t);
  let finish;
  t.mock.method(globalThis, 'setTimeout', (callback) => { finish = callback; return 1; });
  toast('Bilgi', { duration: 6000 });
  assert.equal(target.classList.contains('is-visible'), true);
  finish();
  assert.equal(target.classList.contains('is-visible'), false);
});

test('page notices remain available after navigation until the close action', (t) => {
  documentFixture(t);
  const notice = node();
  showNotice(notice, 'Taslak kaydedildi.', 'success');
  assert.equal(notice.hidden, false);
  assert.equal(notice.className, 'notice notice--success');
  assert.equal(notice.children[0].textContent, 'Taslak kaydedildi.');
  notice.children[1].listeners.click();
  assert.equal(notice.hidden, true);
});
