// Tema ve görünüm yoğunluğu tercihlerinin tarayıcıda uygulanmasını sınar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const initializer = readFileSync(new URL('../public/js/appearance.js', import.meta.url), 'utf8');

function openPage(storage) {
  const classes = new Set();
  const root = { dataset: {}, classList: { toggle: (name, active) => active ? classes.add(name) : classes.delete(name) } };
  const events = new Map();
  const window = { addEventListener: (name, callback) => events.set(name, callback) };
  Object.defineProperty(window, 'localStorage', { get() {
    if (!storage) throw new Error('storage unavailable');
    return storage;
  } });
  runInNewContext(initializer, { document: { documentElement: root }, window });
  return { root, classes, appearance: window.hizliFaturaAppearance, onStorage: events.get('storage') };
}

test('theme selection is restored on the next page while preserving the spacing setting', () => {
  const state = new Map([['hizlifatura-density', 'siki']]);
  const storage = { getItem: (key) => state.get(key), setItem: (key, value) => state.set(key, value) };
  const first = openPage(storage);
  assert.equal(first.root.dataset.theme, 'light');
  first.appearance.set('theme', 'dark');
  assert.equal(first.root.dataset.theme, 'dark');
  const next = openPage(storage);
  assert.equal(next.appearance.get('theme'), 'dark');
  assert.equal(next.classes.has('is-density-tight'), true);
  first.onStorage({ storageArea: storage, key: 'hizlifatura-theme', newValue: 'light' });
  assert.equal(first.root.dataset.theme, 'light');
  first.onStorage({ storageArea: storage, key: null, newValue: null });
  assert.equal(first.appearance.get('density'), 'rahat');
});

test('a storage restriction does not prevent switching themes on the current page', () => {
  const page = openPage(undefined);
  assert.equal(page.appearance.get('theme'), 'light');
  page.appearance.set('theme', 'dark');
  assert.equal(page.root.dataset.theme, 'dark');
  page.onStorage({ storageArea: {}, key: 'hizlifatura-theme', newValue: 'light' });
  assert.equal(page.appearance.get('theme'), 'dark');
});

test('account and sign-in pages load appearance before the base stylesheet', () => {
  for (const name of ['account', 'archive', 'bulk', 'firms', 'help', 'home', 'login', 'manual', 'reset', 'statistics']) {
    const html = readFileSync(new URL(`../pages/${name}.html`, import.meta.url), 'utf8');
    assert.match(html, /<script src="js\/appearance\.js"><\/script>[\s\S]*?<link rel="stylesheet" href="css\/base\.css"/);
  }
});
