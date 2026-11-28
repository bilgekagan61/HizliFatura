(() => {
  const root = document.documentElement;
  const preferences = {
    theme: { key: 'hizlifatura-theme', alternate: 'dark', fallback: 'light', apply: (value) => { root.dataset.theme = value; } },
    density: { key: 'hizlifatura-density', alternate: 'siki', fallback: 'rahat', apply: (value) => root.classList.toggle('is-density-tight', value === 'siki') },
  };
  const current = {};
  let storage;
  try { storage = window.localStorage; } catch { /* Storage can be disabled by the browser. */ }

  function apply(name, value) {
    const preference = preferences[name];
    current[name] = value === preference.alternate ? preference.alternate : preference.fallback;
    preference.apply(current[name]);
  }

  for (const [name, { key }] of Object.entries(preferences)) {
    let saved;
    try { saved = storage?.getItem(key); } catch { /* Apply the default when storage cannot be read. */ }
    apply(name, saved);
  }

  window.hizliFaturaAppearance = {
    get: (name) => current[name],
    set(name, value) {
      apply(name, value);
      try { storage?.setItem(preferences[name].key, current[name]); } catch { /* Keep the current appearance for this visit. */ }
    },
  };

  window.addEventListener('storage', (event) => {
    if (!storage || event.storageArea !== storage) return;
    for (const [name, { key }] of Object.entries(preferences)) {
      if (event.key === key || event.key === null) apply(name, event.newValue);
    }
  });
})();
