// Ardışık düzenlemelerde otomatik kaydetme isteklerini sıraya alır.
export function createAutosave(save, { delay = 400, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const states = new WeakMap();
  const publish = (state, status, message) => {
    state.status = status;
    state.message = message;
    state.onState?.({ status, message });
  };
  async function run(firm, state) {
    state.timer = null;
    if (state.running) { state.queued = true; return; }
    state.running = true;
    const version = state.version;
    publish(state, 'saving', 'Kaydediliyor…');
    try {
      const saved = await save(firm);
      if (saved) state.afterSave?.(saved);
      if (version === state.version) {
        publish(state, saved ? 'saved' : 'incomplete', saved ? 'Kaydedildi.' : 'Kaydedilmedi. Kısa ad, unvan, 10 haneli VKN ve vergi dairesini tamamlayın.');
      }
    } catch (error) {
      if (version === state.version) publish(state, 'error', error instanceof Error ? error.message : 'Firma kaydedilemedi. Tekrar deneyin.');
    } finally {
      state.running = false;
      if (state.queued) {
        state.queued = false;
        void run(firm, state);
      }
    }
  }
  return {
    schedule(firm, afterSave, onState) {
      let state = states.get(firm);
      if (!state) {
        state = { version: 0, timer: null, running: false, queued: false };
        states.set(firm, state);
      }
      state.afterSave = afterSave;
      state.onState = onState;
      state.version += 1;
      if (state.timer !== null) clearTimer(state.timer);
      publish(state, 'pending', 'Değişiklikler kaydedilmeyi bekliyor…');
      state.timer = setTimer(() => { void run(firm, state); }, delay);
    },
    status(firm) {
      const state = states.get(firm);
      return state ? { status: state.status, message: state.message } : null;
    },
  };
}
