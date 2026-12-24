import nodemailer from 'nodemailer';
import { allowedOrigins } from './security.mjs';
import { emailError } from '../public/js/account-validation.js';

export function createResetMailer(env = process.env, origin = allowedOrigins()[0], createTransport = nodemailer.createTransport) {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, SMTP_FROM: from } = env;
  const port = Number(env.SMTP_PORT || 587);
  if (!host || !user || !pass || emailError(from) || ![465, 587].includes(port)) return null;
  const url = new URL(origin);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) return null;
  const transport = createTransport({
    host, port, secure: port === 465, requireTLS: true, auth: { user, pass },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
  });
  return (to, resetPath) => transport.sendMail({
    from, to: { address: to, name: '' },
    subject: 'HızlıFatura parola sıfırlama',
    text: `Yeni parolanızı belirlemek için bu bağlantıyı açın:\n\n${new URL(resetPath, origin).href}\n\nBağlantı 30 dakika geçerlidir ve yalnızca bir kez kullanılabilir. Bu isteği siz yapmadıysanız e-postayı yok sayın.`,
  });
}
