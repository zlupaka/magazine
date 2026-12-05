const enc = new TextEncoder();
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}
// Проверка подписи Telegram: возвращает пользователя или null
async function verify(initData, token) {
  if (!initData || !token) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const str = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => k + '=' + v).join('\n');
  const secret = await hmac('WebAppData', token);
  const sig = [...(await hmac(secret, str))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (sig !== hash) return null;
  if (Date.now() / 1000 - Number(p.get('auth_date')) > 86400) return null;
  try { return JSON.parse(p.get('user')); } catch { return null; }
}
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    // бот: ответ на /start
    if (req.method === 'POST' && url.pathname === '/webhook') {
      const u = await req.json();
      const m = u.message;
      if (m && m.text && m.text.startsWith('/start')) {
        await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: m.chat.id,
            text: 'Добро пожаловать в Paid Shop 👋\nНажмите кнопку, чтобы открыть каталог.',
            reply_markup: { inline_keyboard: [[{ text: 'Открыть магазин', web_app: { url: 'https://magazine.romveselov14.workers.dev' } }]] }
          })
        });
      }
      return new Response('ok');
    }

    // белый список админов (Telegram ID в секрете ADMINS через запятую)
    if (url.pathname === '/api/me') {
      const user = await verify(req.headers.get('X-Init-Data') || '', env.BOT_TOKEN);
      if (!user) return json({ admin: false }, 401);
      const admins = (env.ADMINS || '').split(',').map(s => s.trim()).filter(Boolean);
      return json({ admin: admins.includes(String(user.id)), id: user.id });
    }

    return env.ASSETS.fetch(req);
  }
}
