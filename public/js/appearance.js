// Tema ve görünüm yoğunluğu tercihlerini sayfa yüklenirken uygular.
(() => {
  const root = document.documentElement;
  const preferences = {
    theme: { key: 'hizlifatura-theme', alternate: 'dark', fallback: 'light', apply: (value) => { root.dataset.theme = value; } },
    density: { key: 'hizlifatura-density', alternate: 'siki', fallback: 'rahat', apply: (value) => root.classList.toggle('is-density-tight', value === 'siki') },
  };
  const current = {};
  let storage;
  try { storage = window.localStorage; } catch { /* Tarayıcı yerel depolamayı devre dışı bırakmış olabilir. */ }

  function apply(name, value) {
    const preference = preferences[name];
    current[name] = value === preference.alternate ? preference.alternate : preference.fallback;
    preference.apply(current[name]);
  }

  for (const [name, { key }] of Object.entries(preferences)) {
    let saved;
    try { saved = storage?.getItem(key); } catch { /* Depolama okunamazsa varsayılan tercihi uygula. */ }
    apply(name, saved);
  }

  window.hizliFaturaAppearance = {
    get: (name) => current[name],
    set(name, value) {
      apply(name, value);
      try { storage?.setItem(preferences[name].key, current[name]); } catch { /* Bu ziyaret boyunca mevcut görünümü koru. */ }
    },
  };

  window.addEventListener('storage', (event) => {
    if (!storage || event.storageArea !== storage) return;
    for (const [name, { key }] of Object.entries(preferences)) {
      if (event.key === key || event.key === null) apply(name, event.newValue);
    }
  });
})();
