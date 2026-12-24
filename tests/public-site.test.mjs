// Tanıtım sitesi, yasal sayfalar ve yayın ayarlarına ait kuralları sınar.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { pilotApplicationsOpen, servePublicSite, validatePublicSiteConfig } from '../server/public-site.mjs';

const pagesRoot = fileURLToPath(new URL('../pages/', import.meta.url));
const config = {
  NODE_ENV: 'production',
  APP_ORIGIN: '',
  SITE_OPERATOR_NAME: '',
  SITE_CONTACT_EMAIL: '',
  SITE_KVKK_ADDRESS: '',
  SITE_PILOT_LEGAL_BASIS: '',
  SITE_DATA_RECIPIENTS: '',
  GOOGLE_SITE_VERIFICATION: '',
};

test('the public site keeps a preview local and publishes canonical pages with confirmed business details', async (t) => {
  const previous = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  assert.throws(validatePublicSiteConfig, /HTTPS/);
  assert.equal(pilotApplicationsOpen(), false);

  const server = createServer(async (request, response) => {
    try {
      if (await servePublicSite(request, response, new URL(request.url, 'http://localhost'), pagesRoot)) return;
      response.writeHead(404).end();
    } catch (error) {
      response.destroy(error);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((done) => server.close(done)));
  const root = `http://127.0.0.1:${server.address().port}`;

  process.env.NODE_ENV = 'development';
  const preview = await fetch(root);
  assert.equal(preview.headers.get('x-robots-tag'), 'noindex');
  const previewHtml = await preview.text();
  assert.match(previewHtml, /id="pilotForm"/);
  assert.match(previewHtml, /mailto:bilgekaankm6169@gmail\.com/);
  const previewHeader = previewHtml.match(/<header class="site-header">[\s\S]*?<\/header>/)[0];
  assert.match(previewHeader, /href="#nasil-calisir"/);
  assert.match(previewHeader, /href="\/" aria-current="page"/);
  for (const path of ['kvkk', 'gizlilik', 'cerezler', 'iletisim']) {
    assert.ok(previewHeader.includes(`href="/${path}"`));
  }
  const alias = await fetch(`${root}/index.html?gclid=test`, { redirect: 'manual' });
  assert.equal(alias.status, 308);
  assert.equal(alias.headers.get('location'), '/?gclid=test');
  assert.equal((await fetch(`${root}/sitemap.xml`)).status, 404);

  Object.assign(process.env, { NODE_ENV: 'production', APP_ORIGIN: 'https://pilot.example.test' });
  validatePublicSiteConfig();
  const incomplete = await fetch(root);
  assert.equal(incomplete.headers.get('x-robots-tag'), 'noindex');
  assert.doesNotMatch(await incomplete.text(), /id="pilotForm"/);
  assert.equal(pilotApplicationsOpen(), false);

  Object.assign(process.env, {
    SITE_OPERATOR_NAME: 'Pilot & <Örnek>',
    SITE_CONTACT_EMAIL: 'iletisim@example.test',
    SITE_KVKK_ADDRESS: 'Deneme Cad. No. 1',
    SITE_PILOT_LEGAL_BASIS: 'Test işleme şartı',
    SITE_DATA_RECIPIENTS: 'Test alıcı grubu',
    GOOGLE_SITE_VERIFICATION: 'test-verification-value',
  });
  assert.equal(pilotApplicationsOpen(), true);
  const live = await fetch(`${root}/?utm_source=google`);
  assert.equal(live.headers.get('x-robots-tag'), null);
  assert.match(live.headers.get('strict-transport-security'), /max-age=/);
  const html = await live.text();
  assert.match(html, /rel="canonical" href="https:\/\/pilot\.example\.test\/"/);
  assert.match(html, /google-site-verification/);
  assert.match(html, /id="pilotForm"/);
  assert.match(html, /mailto:iletisim@example\.test/);
  assert.match(html, /Pilot &amp; &lt;Örnek&gt;/);
  assert.doesNotMatch(html, /Pilot & <Örnek>/);

  for (const path of ['kvkk', 'gizlilik', 'cerezler', 'iletisim']) {
    const page = await fetch(`${root}/${path}`);
    assert.equal(page.status, 200);
    const body = await page.text();
    assert.match(body, new RegExp(`https://pilot\\.example\\.test/${path}`));
    const header = body.match(/<header class="site-header">[\s\S]*?<\/header>/)[0];
    assert.equal(header, previewHeader.replace('href="/" aria-current="page"', 'href="/"')
      .replaceAll('href="#', 'href="/#')
      .replace(`href="/${path}"`, `href="/${path}" aria-current="page"`));
    assert.match(body, /<script type="module" src="\/js\/landing\.js"><\/script>/);
  }
  const notice = await (await fetch(`${root}/kvkk`)).text();
  assert.match(notice, /mailto:iletisim@example\.test/);
  assert.match(notice, /Test işleme şartı/);
  assert.match(notice, /Test alıcı grubu/);
  const robots = await (await fetch(`${root}/robots.txt`)).text();
  assert.match(robots, /Sitemap: https:\/\/pilot\.example\.test\/sitemap\.xml/);
  const sitemap = await (await fetch(`${root}/sitemap.xml`)).text();
  assert.equal([...sitemap.matchAll(/<loc>/g)].length, 5);
  assert.doesNotMatch(sitemap, /login|davet|api/);
  assert.equal(await (await fetch(root, { method: 'HEAD' })).text(), '');
});
