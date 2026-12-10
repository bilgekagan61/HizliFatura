const steps = [
  {
    id: 'hosgeldiniz', page: 'home.html', target: '.home__lead',
    title: 'HızlıFatura’ya hoş geldiniz',
    description: 'Bu kısa turda işlemleri yapacağınız düğmeleri göstereceğiz. Ana Sayfa’da günlük kayıtları, hazır taslakları ve kontör bakiyenizi görebilirsiniz.',
  },
  {
    id: 'firma', page: 'firms.html', target: '#addFirmBtn', writerOnly: true,
    title: 'İlk firmanızı ekleyin',
    description: 'Firma Ekle’ye tıklayıp firmanın kısa adını, resmî unvanını, 10 haneli VKN’sini ve vergi dairesini girin. Fatura hazırlarken kesen firmayı bu kayıtlardan seçersiniz.',
  },
  {
    id: 'tablo', page: 'bulk.html', target: '#openSheetsBtn', writerOnly: true,
    title: 'Tablo verilerini içe alın',
    description: 'Sheets veya Excel’den kopyaladığınız hücreleri Tablo Yapıştır ekranına bırakın. Hizmet adını girip sütunların doğru fatura alanlarına eşlendiğini kontrol edin.',
  },
  {
    id: 'ham-kayit', page: 'bulk.html', target: '#parseBulkBtn', writerOnly: true,
    title: 'Ham kayıtları çözümleyin',
    description: 'Mesajları Ham Kayıtlar alanına yapıştırın. Tarihi, varsayılan firmayı ve hizmet adını girin. Çözümle düğmesi kayıtları incelenebilir taslaklara dönüştürür.',
  },
  {
    id: 'taslaklar', page: 'bulk.html', target: '#saveParsedBtn', writerOnly: true,
    title: 'Taslakları inceleyin ve aktarın',
    description: 'Kontrol uyarılarını inceleyin ve gerekirse satırdaki Düzelt seçeneğini kullanın. Seçtiğiniz kayıtlar Taslaklara Aktar ile Faturalar ekranına kaydedilir.',
  },
  {
    id: 'manuel', page: 'manual.html', target: '#manualFirmSelect', writerOnly: true,
    title: 'Tek bir fatura hazırlayın',
    description: 'Manuel Fatura ekranında kesen firmayı seçin, alıcıyı ve mal veya hizmet satırlarını doldurun. Kaydettiğiniz taslağı Faturalar ekranından açabilirsiniz.',
  },
  {
    id: 'faturalar', page: 'archive.html', target: '#archiveSearch',
    title: 'Faturalarınızı bulun',
    description: 'Faturalar ekranında tarih ve firmaya göre filtreleyebilir, alıcı adı veya fatura numarasıyla arama yapabilirsiniz. Bir kaydı açarak ayrıntılarını görüntüleyin.',
  },
  {
    id: 'portal', page: 'archive.html', target: '#queueSelectedBtn', writerOnly: true,
    title: 'Hazır taslakları Portal’a aktarın',
    description: 'Hazır kayıtları seçip GİB Taslağı Oluştur’a tıklayın. Firma hesabıyla oluşturulan belge taslağını e-Arşiv Portal’da inceleyip onaylayabilirsiniz. Her başarılı canlı taslak 1 kontör kullanır.',
  },
  {
    id: 'kontor', page: 'home.html', target: '.home__credits',
    title: 'Kontör bakiyenizi takip edin',
    description: 'Kalan kontöre tıklayarak hareketlerinizi görebilirsiniz. Bu turu daha sonra Yardım ekranından tekrar açabilirsiniz.',
  },
];

export function startOnboarding({ user, page, requestedStep, api, toast }) {
  const available = steps.filter((step) => !step.writerOnly || user.roleCode !== 'goruntuleme');
  let index = requestedStep ? available.findIndex((step) => step.id === requestedStep) : 0;
  if (available[index]?.page !== page) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'onboarding';
  dialog.setAttribute('aria-labelledby', 'onboardingTitle');
  dialog.setAttribute('aria-describedby', 'onboardingDescription');
  dialog.innerHTML = `
    <div class="onboarding__spotlight" aria-hidden="true"></div>
    <div class="onboarding__card">
      <div class="onboarding__header"><strong>Başlangıç turu</strong><span class="onboarding__progress"></span></div>
      <h2 id="onboardingTitle" tabindex="-1"></h2>
      <p id="onboardingDescription"></p>
      <div class="onboarding__actions">
        <button class="btn btn--ghost" type="button" data-onboarding="skip">Turu Atla</button>
        <button class="btn btn--ghost" type="button" data-onboarding="previous">Geri</button>
        <button class="btn btn--primary" type="button" data-onboarding="next">İleri</button>
      </div>
    </div>`;
  document.body.append(dialog);
  const card = dialog.querySelector('.onboarding__card');
  const spotlight = dialog.querySelector('.onboarding__spotlight');
  const progress = dialog.querySelector('.onboarding__progress');
  const title = dialog.querySelector('#onboardingTitle');
  const description = dialog.querySelector('#onboardingDescription');
  const previous = dialog.querySelector('[data-onboarding="previous"]');
  const next = dialog.querySelector('[data-onboarding="next"]');
  const events = new AbortController();
  const listenerOptions = { signal: events.signal };
  let target;

  function positionCard() {
    const margin = 12;
    const gap = 16;
    const width = dialog.clientWidth;
    const height = dialog.clientHeight;
    const { width: cardWidth, height: cardHeight } = card.getBoundingClientRect();
    const bounds = target?.getBoundingClientRect();
    const visible = bounds && bounds.width && bounds.height && bounds.bottom > 0 && bounds.top < height
      && bounds.right > 0 && bounds.left < width;
    dialog.classList.toggle('onboarding--targeted', Boolean(visible));
    let x = (width - cardWidth) / 2;
    let y = (height - cardHeight) / 2;

    if (visible) {
      const left = Math.max(margin / 2, bounds.left - 6);
      const right = Math.min(width - margin / 2, bounds.right + 6);
      const top = Math.max(margin / 2, bounds.top - 6);
      const bottom = Math.min(height - margin / 2, bounds.bottom + 6);
      Object.assign(spotlight.style, {
        left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px`,
      });
      x = (left + right - cardWidth) / 2;
      if (bottom + gap + cardHeight <= height - margin) y = bottom + gap;
      else if (top - gap - cardHeight >= margin) y = top - gap - cardHeight;
      else if (right + gap + cardWidth <= width - margin) {
        x = right + gap;
        y = top;
      } else if (left - gap - cardWidth >= margin) {
        x = left - gap - cardWidth;
        y = top;
      } else y = bounds.top < height / 2 ? height - cardHeight - margin : margin;
    }

    card.style.left = `${Math.max(margin, Math.min(x, width - cardWidth - margin))}px`;
    card.style.top = `${Math.max(margin, Math.min(y, height - cardHeight - margin))}px`;
  }

  const layout = new ResizeObserver(positionCard);
  function showStep() {
    const step = available[index];
    const url = new URL(location.href);
    url.searchParams.set('rehber', step.id);
    history.replaceState(history.state, '', url);
    layout.disconnect();
    target = document.querySelector(step.target);
    title.textContent = step.title;
    description.textContent = step.description;
    progress.textContent = `${index + 1} / ${available.length}`;
    previous.hidden = index === 0;
    next.textContent = index === available.length - 1 ? 'Turu Bitir' : index === 0 ? 'Başla' : 'İleri';
    target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    layout.observe(card);
    if (target) layout.observe(target);
    positionCard();
    title.focus({ preventScroll: true });
  }

  function closeTour() {
    const url = new URL(location.href);
    url.searchParams.delete('rehber');
    history.replaceState(history.state, '', url);
    layout.disconnect();
    events.abort();
    dialog.close();
    dialog.remove();
    if (user.onboardingPending) {
      void api('/api/hesap/baslangic-turu', { method: 'POST', keepalive: true })
        .catch(() => toast('Tur tercihi kaydedilemedi. Başlangıç turu bir sonraki girişte tekrar açılabilir.'));
    }
  }

  function move(offset) {
    const nextStep = available[index + offset];
    if (!nextStep) return closeTour();
    if (nextStep.page !== page) {
      location.replace(`${nextStep.page}?rehber=${nextStep.id}`);
      return;
    }
    index += offset;
    showStep();
  }

  dialog.querySelector('[data-onboarding="skip"]').addEventListener('click', closeTour, listenerOptions);
  previous.addEventListener('click', () => move(-1), listenerOptions);
  next.addEventListener('click', () => move(1), listenerOptions);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeTour();
  }, listenerOptions);
  window.addEventListener('resize', positionCard, listenerOptions);
  window.addEventListener('scroll', positionCard, { ...listenerOptions, passive: true });
  dialog.showModal();
  showStep();
}
