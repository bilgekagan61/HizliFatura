// Yeni uygulama bildirimlerini ekranda gösterir ve aynı oturumda tekrarlanmasını önler.
const types = new Set(['bilgi', 'uyari', 'basari', 'hata']);

export function createNotificationPopups(userId, openNotification) {
  const storageKey = `hizlifatura-notification-seen:${userId}`;
  let seen = new Set();
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
    if (Array.isArray(saved)) seen = new Set(saved.map(String));
  } catch {
    // Tarayıcı oturum depolamasını kapatsa da bu sayfada bildirim takibi yapılır.
  }

  function render(notification) {
    let region = document.querySelector('#notificationPopups');
    if (!region) {
      region = document.createElement('div');
      region.id = 'notificationPopups';
      region.className = 'notification-popups';
      region.setAttribute('aria-label', 'Yeni bildirimler');
      region.setAttribute('aria-live', 'polite');
      document.body.append(region);
    }
    const card = document.createElement('article');
    card.className = `notification-popup notification-popup--${types.has(notification.tur) ? notification.tur : 'bilgi'}`;
    card.dataset.popupNotificationId = String(notification.id);
    const title = document.createElement('strong');
    title.textContent = notification.baslik || 'Yeni bildirim';
    const message = document.createElement('p');
    message.textContent = notification.mesaj || '';
    const actions = document.createElement('div');
    actions.className = 'notification-popup__actions';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'btn btn--primary';
    open.textContent = notification.baglanti ? 'Görüntüle' : 'Okundu yap';
    open.addEventListener('click', async () => {
      open.disabled = true;
      try {
        await openNotification(notification);
        card.remove();
      } catch {
        open.disabled = false;
      }
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn btn--text';
    close.textContent = 'Kapat';
    close.addEventListener('click', () => card.remove());
    actions.append(open, close);
    card.append(title, message, actions);
    region.prepend(card);
    // En yeni üç bildirim ekranda kalır. Diğerleri bildirim listesinden açılabilir.
    while (region.children.length > 3) region.lastElementChild.remove();
  }

  return (notifications) => {
    if (document.hidden) return false;
    const readIds = new Set(notifications.filter((item) => item.okundu).map((item) => String(item.id)));
    document.querySelectorAll('#notificationPopups [data-popup-notification-id]').forEach((card) => {
      if (readIds.has(card.dataset.popupNotificationId)) card.remove();
    });
    const unseen = notifications.filter((item) => item.id != null && !seen.has(String(item.id)));
    if (!unseen.length) return false;
    for (const item of unseen) seen.add(String(item.id));
    seen = new Set([...seen].slice(-100));
    try {
      sessionStorage.setItem(storageKey, JSON.stringify([...seen]));
    } catch {
      // Depolama hatası ekranda bildirim gösterilmesini engellemez.
    }
    const unread = unseen.filter((item) => !item.okundu).slice(0, 3);
    unread.reverse().forEach(render);
    return unread.length > 0;
  };
}
