// Yeni bildirimlerin otomatik gösterilmesini ve sayfa geçişlerinde tekrarlanmamasını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotificationPopups } from '../public/js/notification-popups.js';

function element() {
  return {
    children: [], dataset: {}, handlers: {}, textContent: '',
    get lastElementChild() { return this.children.at(-1); },
    setAttribute() {},
    addEventListener(name, callback) { this.handlers[name] = callback; },
    append(...nodes) { nodes.forEach((node) => { node.parent = this; this.children.push(node); }); },
    prepend(node) { node.parent = this; this.children.unshift(node); },
    remove() { this.parent.children = this.parent.children.filter((node) => node !== this); },
  };
}

function fixture(t) {
  const body = element();
  const storage = new Map();
  const originalDocument = globalThis.document;
  const originalStorage = globalThis.sessionStorage;
  const region = () => body.children.find((child) => child.id === 'notificationPopups');
  globalThis.document = {
    body, hidden: false, createElement: element,
    querySelector: region, querySelectorAll: () => region()?.children || [],
  };
  globalThis.sessionStorage = {
    getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value),
  };
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
    if (originalStorage === undefined) delete globalThis.sessionStorage; else globalThis.sessionStorage = originalStorage;
  });
  return { body, region };
}

const notification = (id, okundu = false) => ({ id, okundu, tur: 'bilgi', baslik: `Bildirim ${id}`, mesaj: '<gelen metin>', baglanti: 'account.html#kontor-talepleri' });

test('Yeni bildirim görünür, kapatıldıktan ve sayfa değiştikten sonra tekrarlanmaz', (t) => {
  const { body, region } = fixture(t);
  const receive = createNotificationPopups('1', async () => {});
  assert.equal(receive([notification('2')]), true);
  assert.equal(region().children[0].children[1].textContent, '<gelen metin>');
  region().children[0].children[2].children[1].handlers.click();
  assert.equal(receive([notification('2')]), false);
  assert.equal(region().children.length, 0);
  body.children = [];
  const nextPage = createNotificationPopups('1', async () => {});
  assert.equal(nextPage([notification('2')]), false);
  assert.equal(nextPage([notification('3'), notification('2')]), true);
  assert.equal(region().children[0].children[0].textContent, 'Bildirim 3');
});

test('Gizli sayfada bekleyen bildirim görünür sayfada gösterilir ve okunduğunda kapanır', async (t) => {
  const { region } = fixture(t);
  const opened = [];
  const receive = createNotificationPopups('2', async (item) => { opened.push(item.id); });
  document.hidden = true;
  assert.equal(receive([notification('4')]), false);
  document.hidden = false;
  assert.equal(receive([notification('4'), notification('3', true)]), true);
  assert.equal(region().children.length, 1);
  await region().children[0].children[2].children[0].handlers.click();
  assert.deepEqual(opened, ['4']);
  assert.equal(region().children.length, 0);
  receive([notification('5')]);
  receive([notification('5', true)]);
  assert.equal(region().children.length, 0);
});
