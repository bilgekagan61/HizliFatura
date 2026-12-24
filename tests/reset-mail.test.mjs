import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import nodemailer from 'nodemailer';
import { createResetMailer } from '../server/reset-mail.mjs';
import { requestPasswordReset } from '../server/password-recovery.mjs';

const env = { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'test', SMTP_PASS: 'test', SMTP_FROM: 'sender@example.test' };
const origin = 'https://app.example.test';

test('missing settings and insecure public origins disable mail', () => {
  assert.equal(createResetMailer({}, origin), null);
  assert.equal(createResetMailer(env, 'http://app.example.test'), null);
});

test('only the registered address receives the recovery link via SMTP', async (t) => {
  const messages = [];
  const server = createServer(socket => {
    socket.write('220 localhost\r\n');
    let data = null;
    createInterface({ input: socket }).on('line', line => {
      if (data !== null) {
        if (line !== '.') return data.push(line);
        messages.push(data.join('\n'));
        data = null;
      } else if (line === 'DATA') {
        data = [];
        return socket.write('354 Send message\r\n');
      } else if (line === 'QUIT') return socket.end('221 Bye\r\n');
      socket.write('250 OK\r\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const sendLink = createResetMailer(env, origin, options => {
    assert.equal(options.requireTLS, true);
    assert.equal(options.port, 587);
    // Test sunucusu yalnızca yerel bellekte mesaj toplar.
    return nodemailer.createTransport({ host: '127.0.0.1', port: server.address().port, ignoreTLS: true });
  });
  let digest;
  const jobs = [];
  const withTransaction = work => {
    const job = work({ query: async (_, [email, hash]) => {
      if (email !== 'user@example.test') return { rows: [] };
      digest = hash;
      return { rows: [{ eposta: email }] };
    } });
    jobs.push(job);
    return job;
  };
  const request = email => requestPasswordReset(email, { sendLink, withTransaction });
  const response = request('User@example.test');
  assert.deepEqual(response, request('missing@example.test'));
  assert.deepEqual(response, {
    delivery: 'email',
    message: 'E-posta adresiniz sistemde kayıtlıysa sıfırlama bağlantısı gönderilecektir.',
  });
  await Promise.all(jobs);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /To: user@example.test/);
  const body = messages[0].split('\n\n').slice(1).join('\n\n');
  const text = /encoding: base64/i.test(messages[0])
    ? Buffer.from(body, 'base64').toString() : body.replace(/=\n/g, '').replace(/=3D/g, '=');
  const token = text.match(/https:\/\/app\.example\.test\/reset\.html#token=([\w-]{43})/)[1];
  assert.equal(digest, 'reset-v1:' + createHash('sha256').update(token).digest('hex'));
});
