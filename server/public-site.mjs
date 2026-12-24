// Tanıtım ve yasal sayfaları, ortak şablonları ve yayın ayarlarını işler.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { securityHeaders } from './http.mjs';

const publicPages = new Map([
  ['/', {}],
  ['/iletisim', { title: 'İletişim | HızlıFatura', description: 'HızlıFatura pilot programı, destek ve veri sorumlusu iletişim bilgileri.' }],
  ['/kvkk', { title: 'KVKK Aydınlatma Metni | HızlıFatura', description: 'Pilot başvurusu ve hesap işlemlerinde kişisel verilerin işlenmesine ilişkin bilgiler.' }],
  ['/gizlilik', { title: 'Gizlilik Politikası | HızlıFatura', description: 'Başvuru, hesap ve fatura çalışma alanındaki verilerin nasıl kullanıldığı.' }],
  ['/cerezler', { title: 'Çerez Bilgileri | HızlıFatura', description: 'HızlıFatura oturum çerezi ve tarayıcıda saklanan arayüz tercihleri.' }],
]);

function escapeMarkup(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function clean(value) {
  return String(value || '').trim();
}

function publicOrigin() {
  const origin = clean(process.env.APP_ORIGIN);
  const url = URL.parse(origin);
  return url?.protocol === 'https:' && url.origin === origin ? origin : '';
}

function legalDetails() {
  const email = clean(process.env.SITE_CONTACT_EMAIL) || 'bilgekaankm6169@gmail.com';
  return {
    operator: clean(process.env.SITE_OPERATOR_NAME),
    email: /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email) ? email : '',
    address: clean(process.env.SITE_KVKK_ADDRESS),
    legalBasis: clean(process.env.SITE_PILOT_LEGAL_BASIS),
    recipients: clean(process.env.SITE_DATA_RECIPIENTS),
  };
}

// Yayın ortamında zorunlu tanıtım sitesi ayarlarının geçerli olup olmadığını kontrol eder.
export function validatePublicSiteConfig() {
  if (process.env.NODE_ENV === 'production' && !publicOrigin()) {
    throw new Error('Üretimde APP_ORIGIN herkese açık HTTPS adresi olmalıdır.');
  }
}

export function pilotApplicationsOpen() {
  const configured = clean(process.env.APP_ORIGIN);
  const local = !configured || ['127.0.0.1', 'localhost', '[::1]'].includes(URL.parse(configured)?.hostname);
  if (process.env.NODE_ENV !== 'production' && local && !publicOrigin()) return true;
  return Boolean(publicOrigin() && Object.values(legalDetails()).every(Boolean));
}

function documentHead(pathname, origin) {
  if (!origin) return '';
  const url = escapeMarkup(origin + pathname);
  const verification = pathname === '/' ? clean(process.env.GOOGLE_SITE_VERIFICATION) : '';
  const meta = /^[A-Za-z0-9_-]{10,150}$/.test(verification)
    ? `<meta name="google-site-verification" content="${verification}" />` : '';
  return `<link rel="canonical" href="${url}" /><meta property="og:url" content="${url}" />${meta}`;
}

function contactEmail(email) {
  if (!email) return '';
  const [name, domain] = email.split('@');
  return `<a href="mailto:${encodeURIComponent(name)}@${encodeURIComponent(domain)}">${escapeMarkup(email)}</a>`;
}

// Tanıtım ve yasal sayfaları sunar, şablon yer tutucularını gerçek içerikle değiştirir.
export async function servePublicSite(request, response, url, pagesRoot) {
  const { pathname } = url;
  if (!['GET', 'HEAD'].includes(request.method)) return false;
  const origin = publicOrigin();
  const pilotOpen = pilotApplicationsOpen();
  const indexable = Boolean(origin && pilotOpen);
  if (pathname === '/index.html') {
    response.writeHead(308, { ...securityHeaders('text/plain; charset=utf-8'), Location: `/${url.search}` });
    response.end();
    return true;
  }
  if (pathname === '/robots.txt') {
    const body = `User-agent: *\nDisallow: /api/\n${indexable ? `Sitemap: ${origin}/sitemap.xml\n` : ''}`;
    response.writeHead(200, securityHeaders('text/plain; charset=utf-8'));
    response.end(request.method === 'HEAD' ? undefined : body);
    return true;
  }
  if (pathname === '/sitemap.xml') {
    const body = indexable
      ? `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...publicPages.keys()].map((path) => `<url><loc>${escapeMarkup(origin + path)}</loc></url>`).join('')}</urlset>`
      : 'Site haritası HTTPS adresi yapılandırıldığında kullanılabilir.';
    response.writeHead(indexable ? 200 : 404, securityHeaders(indexable ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8'));
    response.end(request.method === 'HEAD' ? undefined : body);
    return true;
  }

  const page = publicPages.get(pathname);
  if (!page) return false;
  const details = legalDetails();
  const contact = contactEmail(details.email);
  const isHome = pathname === '/';
  const [template, header, content] = await Promise.all([
    readFile(resolve(pagesRoot, isHome ? 'index.html' : 'layout.html'), 'utf8'),
    readFile(resolve(pagesRoot, 'site-header.html'), 'utf8'),
    isHome ? null : readFile(resolve(pagesRoot, `${pathname.slice(1)}.html`), 'utf8'),
  ]);
  let navigation = header.replace(`href="${pathname}"`, `href="${pathname}" aria-current="page"`);
  if (isHome) navigation = navigation.replaceAll('href="/#', 'href="#');
  let body;
  if (isHome) {
    body = template;
    if (!pilotOpen) {
      body = body.replace(/<!-- pilot-form -->[\s\S]*?<!-- \/pilot-form -->/, '<p class="pilot__closed">Pilot başvuruları şu anda kapalı.</p>');
    }
    body = body.replace('<!-- site-operator -->', () => details.operator ? `<span>${escapeMarkup(details.operator)}</span>` : '');
    body = body.replace('<!-- site-contact -->', () => contact ? `<p>Başvuruyla ilgili sorularınız için ${contact} adresinden bize ulaşabilirsiniz.</p>` : '');
  } else {
    body = template.replace('<!-- title -->', () => escapeMarkup(page.title))
      .replace('<!-- description -->', () => escapeMarkup(page.description))
      .replace('<!-- content -->', () => content)
      .replaceAll('<!-- operator -->', () => escapeMarkup(details.operator || 'Veri sorumlusu bilgisi henüz yayınlanmadı.'))
      .replaceAll('<!-- email -->', () => contact || 'İletişim e-postası henüz yayınlanmadı.')
      .replaceAll('<!-- address -->', () => escapeMarkup(details.address || 'Başvuru adresi henüz yayınlanmadı.'))
      .replaceAll('<!-- legal-basis -->', () => escapeMarkup(details.legalBasis || 'Uygulanacak hukuki sebep üretimden önce veri sorumlusu tarafından belirlenir.'))
      .replaceAll('<!-- recipients -->', () => escapeMarkup(details.recipients || 'Alıcı grupları, aktarım amaçları ve varsa yurt dışı aktarımı üretimden önce belirtilir.'));
  }
  body = body.replace('<!-- site-head -->', () => documentHead(pathname, origin))
    .replace('<!-- site-header -->', () => navigation);
  response.writeHead(200, {
    ...securityHeaders('text/html; charset=utf-8'),
    ...(!indexable ? { 'X-Robots-Tag': 'noindex' } : {}),
  });
  response.end(request.method === 'HEAD' ? undefined : body);
  return true;
}
