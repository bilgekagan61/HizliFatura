// Tablo sütunlarının sürüklenerek yeniden sıralanmasını sağlar.
export function bindSheetColumnDrag(header, scroller, moveColumn) {
  let drag = null;

  function markTarget() {
    const { left, right } = scroller.getBoundingClientRect();
    const x = Math.max(left + 1, Math.min(right - 1, drag.x));
    const hit = drag.columns.findIndex((cell) => {
      const bounds = cell.getBoundingClientRect();
      return x >= bounds.left && x < bounds.right;
    });
    const target = hit < 0 ? drag.from : hit;
    drag.columns[drag.to]?.removeAttribute('data-sheet-drop');
    drag.to = target;
    if (target !== drag.from) drag.columns[target].dataset.sheetDrop = target < drag.from ? 'before' : 'after';
  }

  function scrollNearEdge() {
    if (!drag?.active) return;
    const { left, right } = scroller.getBoundingClientRect();
    const edge = Math.min(40, (right - left) / 4);
    const leftPressure = Math.max(0, left + edge - drag.x);
    const rightPressure = Math.max(0, drag.x - right + edge);
    if (leftPressure || rightPressure) {
      scroller.scrollLeft += Math.max(-18, Math.min(18, (rightPressure - leftPressure) / 3));
      markTarget();
    }
    drag.frame = requestAnimationFrame(scrollNearEdge);
  }

  function finish(shouldMove) {
    if (!drag) return;
    const { handle, pointerId, active, from, to, columns, frame } = drag;
    drag = null;
    if (frame != null) cancelAnimationFrame(frame);
    columns[from].classList.remove('is-moving');
    columns[to].removeAttribute('data-sheet-drop');
    if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    if (shouldMove && active && from !== to) moveColumn(from, to);
  }

  header.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-sheet-handle]');
    if (!handle || drag || event.button !== 0 || event.isPrimary === false) return;
    const from = Number(handle.closest('[data-sheet-column]').dataset.sheetColumn);
    drag = { handle, pointerId: event.pointerId, from, to: from, startX: event.clientX,
      x: event.clientX, columns: [...header.querySelectorAll('[data-sheet-column]')], active: false, frame: null };
    handle.focus({ preventScroll: true });
    handle.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  });

  header.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    if (!drag.active) {
      if (Math.abs(drag.x - drag.startX) < 5) return;
      drag.active = true;
      drag.columns[drag.from].classList.add('is-moving');
      drag.frame = requestAnimationFrame(scrollNearEdge);
    }
    markTarget();
  });

  header.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    if (drag.active) markTarget();
    finish(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    header.addEventListener(type, (event) => { if (drag?.pointerId === event.pointerId) finish(false); });
  }

  header.addEventListener('keydown', (event) => {
    const handle = event.target.closest('[data-sheet-handle]');
    if (!handle) return;
    if (event.key === 'Escape' && drag) {
      event.preventDefault();
      finish(false);
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const from = Number(handle.closest('[data-sheet-column]').dataset.sheetColumn);
    moveColumn(from, from + (event.key === 'ArrowLeft' ? -1 : 1));
  });

  return () => finish(false);
}
