import type { APIRoute } from 'astro';

// Заявка з форми «Отримати консультацію» → Telegram-бот.
// Секрети Worker (Settings → Variables and Secrets): TG_BOT_TOKEN, TG_CHAT_ID, TURNSTILE_SECRET_KEY.
export const prerender = false;

const clip = (s: unknown, n: number) => String(s ?? '').trim().slice(0, n);

// Російський мобільний: +7 9xx / 7 9xx / 8 9xx (11 цифр). Казахстан (+7 7xx) не позначаємо.
export const isRussianMobile = (contact: string) => {
  for (const m of contact.matchAll(/\+?[\d][\d\s()\-.]{8,}\d/g)) {
    const d = m[0].replace(/\D/g, '');
    if (d.length === 11 && (d.startsWith('79') || (d.startsWith('89') && !m[0].startsWith('+')))) return true;
  }
  return false;
};

async function turnstileCheck(secret: string, token: string, ip: string | null): Promise<string> {
  if (!token) return 'no-token';
  const fd = new FormData();
  fd.append('secret', secret);
  fd.append('response', token);
  if (ip) fd.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: fd });
    const j: any = await r.json();
    return j.success === true ? '' : (j['error-codes'] || []).join(',') || 'unknown';
  } catch {
    return 'siteverify-unreachable';
  }
}

// Відкриття адреси браузером або роботом: не 404, і в пошук не потрапляє
export const GET: APIRoute = () => new Response('method not allowed', { status: 405, headers: { Allow: 'POST', 'X-Robots-Tag': 'noindex, nofollow' } });

export const POST: APIRoute = async ({ request, locals }) => {
  let body: any;
  try { body = await request.json(); } catch { return new Response('bad request', { status: 400 }); }

  // Пастка для ботів: тихо відкидаємо, але відповідаємо «успішно»
  if (clip(body.website, 200) || clip(body.company_site, 200)) return new Response('ok');

  const name = clip(body.name, 100), contact = clip(body.contact, 150), message = clip(body.message, 2000), page = clip(body.page, 200);
  if (!name || !contact) return new Response('bad request', { status: 400 });

  const env = (locals as any).runtime?.env ?? {};
  if (!env.TG_BOT_TOKEN || !env.TG_CHAT_ID) return new Response('not configured', { status: 503 });

  // Turnstile: перевіряємо, лише коли секрет доданий у Worker
  if (env.TURNSTILE_SECRET_KEY) {
    const err = await turnstileCheck(env.TURNSTILE_SECRET_KEY, clip(body.ts_token, 2048), request.headers.get('CF-Connecting-IP'));
    if (err) { console.log('turnstile fail:', err); return new Response('verification failed: ' + err, { status: 403 }); }
  }

  const flag = isRussianMobile(contact) ? '⚠️ Російський номер\n' : '';
  const text = `${flag}Нова заявка з сайту\nІм'я: ${name}\nКонтакт: ${contact}\n${message ? 'Повідомлення: ' + message + '\n' : ''}Сторінка: ${page}`;
  const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TG_CHAT_ID, text }),
  });
  return new Response(r.ok ? 'ok' : 'upstream error', { status: r.ok ? 200 : 502 });
};
