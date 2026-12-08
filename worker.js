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
const okName = n => /^[a-z0-9-]{1,80}\.jpg$/.test(n);
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const SHOP_URL = 'https://magazine.romveselov14.workers.dev';
const CAT = { tshirts: 'Футболки', pants: 'Штаны', acc: 'Аксессуары', shoes: 'Обувь' };
const h = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const money = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ₽';
const tgApi = (env, method, body) => fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const KB = { inline_keyboard: [[{ text: 'Открыть магазин', web_app: { url: SHOP_URL } }], [{ text: 'Не присылать', callback_data: 'unsub' }]] };
// текст «Пополнение»: новинки по категориям
function annText(ids, products) {
  const by = {};
  for (const id of ids) { const p = products.find(x => x.id === id); if (p) (by[p.cat] = by[p.cat] || []).push(p); }
  const blocks = Object.entries(by).map(([c, ps]) => `<blockquote><b>${h(CAT[c] || c)}</b>\n${ps.map(p => `${h(p.name)} · ${money(p.price)}`).join('\n')}</blockquote>`);
  return blocks.length ? `<b>Пополнение</b>\n\n${blocks.join('\n')}` : '';
}

const ST = { new: 'Ждёт оплаты', paid_pending: 'Проверяем оплату', paid: 'Оплачен', shipped: 'Отправлен', rejected: 'Оплата не найдена', canceled: 'Отменён' };
const DL = { cdek: 'СДЭК', avito: 'Авито Доставка', yandex: 'Яндекс Курьер (Москва)' };
const DEFAULT_DELIVERY = {
  cdek: { on: true, note: 'Доставка СДЭК оплачивается по тарифу СДЭК. Если посылка крупная, выбирайте пункт выдачи вместо постамата: размер ограничен ячейкой.' },
  avito: { on: true, note: 'Оплата товара и доставки проходит на Авито. Лимит посылки по правилам Авито: до 20 кг и 150 см по сумме сторон.' },
  yandex: { on: true, note: 'Только по Москве. Стоимость и время менеджер согласует с вами.' }
};
const labelOf = o => (o.delivery === 'avito' && o.status === 'paid_pending') ? 'Оформляем на Авито' : ST[o.status];
const ids = s => (s || '').split(',').map(x => x.trim()).filter(Boolean);
const kvj = async (env, k, d) => JSON.parse((await env.SHOP.get(k)) || JSON.stringify(d));
const put = (env, k, v) => env.SHOP.put(k, JSON.stringify(v));
const isStaff = (env, id) => [...ids(env.ADMINS), ...ids(env.MANAGERS)].includes(String(id));
const managers = env => (ids(env.MANAGERS).length ? ids(env.MANAGERS) : ids(env.ADMINS));
const who = (req, env) => verify(req.headers.get('X-Init-Data') || '', env.BOT_TOKEN);
const say = (env, uid, text) => tgApi(env, 'sendMessage', { chat_id: uid, text, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Открыть магазин', web_app: { url: SHOP_URL } }]] } });
const closeOpen = async (env, id) => put(env, 'open', (await kvj(env, 'open', [])).filter(x => Number(x) !== Number(id)));
const orderText = o => `<b>Заказ №${o.id}</b> · ${labelOf(o)}\nСумма: ${money(o.total)}${o.promo ? ` (промокод ${h(o.promo)}, −${money(o.discount)})` : ''} · ${o.delivery === 'avito' ? 'оплата на Авито' : o.method === 'sbp' ? 'СБП' : 'карта'}\nДоставка: ${DL[o.delivery] || 'СДЭК'}\n` + (o.fio ? `Получатель: ${h(o.fio)}\n` : '') + `Телефон: ${h(o.phone)}\n` + (o.city ? `Город: ${h(o.city)}\n` : '') + (o.addr ? `Адрес: ${h(o.addr)}\n` : '') + (o.link ? `Карточка Авито: ${h(o.link)}\n` : '') + (o.note ? `Комментарий: ${h(o.note)}\n` : '') + `Telegram: ${o.username ? '@' + h(o.username) : 'без ника'} (id ${o.uid})\n` + o.items.map(i => `— ${h(i.name)}${i.size ? ' · ' + h(i.size) : ''}${i.color ? ' · ' + h(i.color) : ''} × ${i.qty}`).join('\n') + (o.track ? `\nТрек: ${h(o.track)}` : '');
const notifyManagers = async (env, o) => { for (const mid of managers(env)) await tgApi(env, 'sendMessage', { chat_id: mid, text: orderText(o), parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '✅ Подтвердить оплату', callback_data: 'ok:' + o.id }, { text: '❌ Отклонить', callback_data: 'no:' + o.id }]] } }); };
// смена статуса заказа: ok (оплата принята), no (отклонить), ship (отправлен + трек)
async function priceItems(env, raw) {
  const prods = await kvj(env, 'products', []), items = [];
  let total = 0;
  for (const c of (raw || []).slice(0, 30)) {
    const p = prods.find(x => x.id === c.id), q = Math.min(20, Math.max(1, +c.qty || 0));
    if (!p || p.soldout || (p.sizes.length && !p.sizes.includes(c.size)) || (p.colors.length && !p.colors.includes(c.color))) return { error: 'Некоторые товары недоступны. Обновите корзину.' };
    items.push({ id: p.id, name: p.name, price: p.price, size: c.size || '', color: c.color || '', qty: q }); total += p.price * q;
  }
  return { items, total };
}
// промокоды: проверка и учёт активаций
async function promoCheck(env, uid, code, total) {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return { error: 'Введите промокод' };
  const p = (await kvj(env, 'promos', [])).find(x => x.code === c);
  if (!p || p.status !== 'active') return { error: 'Промокод не найден' };
  if (p.expires && Date.now() > p.expires) return { error: 'Срок промокода истёк' };
  if (p.max && p.used >= p.max) return { error: 'Промокод закончился' };
  if (p.perUser && await env.SHOP.get(`pu:${c}:${uid}`)) return { error: 'Вы уже использовали этот промокод' };
  const d = p.type === 'fixed' ? p.value : Math.floor(total * p.value / 100);
  return { code: c, discount: Math.max(0, Math.min(d, total - 1)) };
}
async function promoUse(env, uid, code, delta) {
  const L = await kvj(env, 'promos', []), p = L.find(x => x.code === code);
  if (!p) return;
  p.used = Math.max(0, (p.used || 0) + delta);
  await put(env, 'promos', L);
  if (delta > 0) await env.SHOP.put(`pu:${code}:${uid}`, '1'); else await env.SHOP.delete(`pu:${code}:${uid}`);
}
async function act(env, id, action, track) {
  const o = await kvj(env, 'order:' + id, null);
  if (!o) return { error: 'заказ не найден' };
  const from = o.status, early = from === 'paid_pending' || from === 'new';
  if (action === 'ok' && early) { o.status = 'paid'; await say(env, o.uid, `Оплата заказа №${o.id} принята ✅ Готовим отправку, напишем, когда заказ уйдёт.`); }
  else if (action === 'no' && early) {
    o.status = 'rejected';
    if (o.promo) await promoUse(env, o.uid, o.promo, -1);
    const n = +(await env.SHOP.get('rej:' + o.uid) || 0) + 1;
    await env.SHOP.put('rej:' + o.uid, String(n));
    if (n >= 3) await env.SHOP.put('ban:' + o.uid, '1');
    await say(env, o.uid, `Оплату заказа №${o.id} найти не удалось. Если вы платили, напишите менеджеру.`);
  } else if (action === 'ship' && from === 'paid') {
    if (!track) return { error: 'нужен трек-номер' };
    o.status = 'shipped'; o.track = track;
    await say(env, o.uid, `Заказ №${o.id} отправлен 🚚\nТрек-номер: ${h(track)}`);
  } else return { error: 'заказ уже обработан: ' + ST[from] };
  await put(env, 'order:' + id, o);
  await closeOpen(env, id);
  return { order: o };
}

export default {
  // раз в час: отмена неоплаченных заказов старше 24 часов
  async scheduled(ev, env) {
    if (!env.SHOP) return;
    const open = await kvj(env, 'open', []), keep = [];
    for (const id of open.slice(0, 40)) {
      const o = await kvj(env, 'order:' + id, null);
      if (!o || o.status !== 'new') continue;
      if (Date.now() - o.created > 864e5) { o.status = 'canceled'; if (o.promo) await promoUse(env, o.uid, o.promo, -1); await put(env, 'order:' + id, o); await say(env, o.uid, `Заказ №${id} отменён: оплата не поступила за 24 часа.`); }
      else keep.push(id);
    }
    await put(env, 'open', [...keep, ...open.slice(40)]);
  },

  async fetch(req, env) {
    const url = new URL(req.url);

    // бот: /start подписывает на уведомления, кнопка «Не присылать» отписывает
    if (req.method === 'POST' && url.pathname === '/webhook') {
      const u = await req.json();
      const m = u.message, cq = u.callback_query;
      if (cq && /^(ok|no|ship):\d+$/.test(cq.data || '')) {
        const [a, id] = cq.data.split(':');
        const ans = text => tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text });
        if (!env.SHOP || !isStaff(env, cq.from.id)) { await ans('Нет доступа'); return new Response('ok'); }
        if (a === 'ship') {
          await tgApi(env, 'sendMessage', { chat_id: cq.from.id, text: `Трек-номер для заказа №${id}: ответьте на это сообщение`, reply_markup: { force_reply: true, input_field_placeholder: 'Трек-номер' } });
          await ans('Ожидаю трек-номер'); return new Response('ok');
        }
        const r = await act(env, id, a);
        await ans(r.error || (a === 'ok' ? 'Оплата подтверждена ✅' : 'Заказ отклонён'));
        if (!r.error) await tgApi(env, 'editMessageReplyMarkup', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, reply_markup: { inline_keyboard: a === 'ok' ? [[{ text: '📦 Отправил — ввести трек', callback_data: 'ship:' + id }]] : [] } });
        return new Response('ok');
      }
      if (m && m.reply_to_message && m.text && env.SHOP && isStaff(env, m.from.id)) {
        const t = (m.reply_to_message.text || '').match(/заказа №(\d+)/);
        if (t) {
          const r = await act(env, t[1], 'ship', m.text.trim().slice(0, 80));
          await tgApi(env, 'sendMessage', { chat_id: m.chat.id, text: r.error ? 'Ошибка: ' + r.error : `Заказ №${t[1]} отмечен отправленным, покупателю сообщение ушло ✅` });
          return new Response('ok');
        }
      }
      if (m && m.text && m.text.startsWith('/start')) {
        if (env.SHOP) await env.SHOP.put('sub:' + m.chat.id, '1');
        await tgApi(env, 'sendMessage', {
          chat_id: m.chat.id,
          text: 'Добро пожаловать в Paid Shop 👋\nНажмите кнопку, чтобы открыть каталог. Мы сообщим, когда появятся новые вещи.',
          reply_markup: { inline_keyboard: [[{ text: 'Открыть магазин', web_app: { url: SHOP_URL } }]] }
        });
      }
      if (cq && cq.data === 'unsub') {
        if (env.SHOP) await env.SHOP.delete('sub:' + cq.from.id);
        await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Больше не будем присылать уведомления' });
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

    // заказы покупателей
    if (url.pathname === '/api/order' && req.method === 'POST') {
      const user = await who(req, env);
      if (!user) return json({ error: 'Откройте магазин из Telegram' }, 401);
      if (!env.SHOP) return json({ error: 'Магазин ещё настраивается' }, 503);
      if (await env.SHOP.get('ban:' + user.id)) return json({ error: 'Заказы недоступны. Свяжитесь с менеджером.' }, 403);
      if (Date.now() - +(await env.SHOP.get('last:' + user.id) || 0) < 60000) return json({ error: 'Подождите минуту перед новым заказом' }, 429);
      const prev = await Promise.all((await kvj(env, 'uo:' + user.id, [])).slice(-5).map(i => kvj(env, 'order:' + i, null)));
      if (prev.filter(o => o && (o.status === 'new' || o.status === 'paid_pending')).length >= 2) return json({ error: 'У вас уже 2 открытых заказа' }, 429);
      const b = await req.json(), pr = await priceItems(env, b.items);
      if (pr.error) return json({ error: pr.error }, 400);
      const items = pr.items, subtotal = pr.total;
      let promo = '', discount = 0;
      if (b.promo) { const r = await promoCheck(env, user.id, b.promo, subtotal); if (r.error) return json({ error: r.error }, 400); promo = r.code; discount = r.discount; }
      const total = subtotal - discount;
      const dm = ['cdek', 'avito', 'yandex'].includes(b.delivery) ? b.delivery : 'cdek';
      const dcfg = { ...DEFAULT_DELIVERY, ...(await kvj(env, 'delivery', {})) };
      if (dcfg[dm] && dcfg[dm].on === false) return json({ error: 'Этот способ доставки сейчас недоступен' }, 400);
      const t = (v, n) => String(v || '').trim().slice(0, n);
      const fio = t(b.fio, 100), phone = t(b.phone, 30), city = dm === 'yandex' ? 'Москва' : t(b.city, 80), addr = t(b.addr, 200), link = t(b.link, 300), note = t(b.note, 300);
      const bad = phone.length < 6 || (dm !== 'avito' && (fio.length < 3 || addr.length < 3)) || (dm === 'cdek' && city.length < 2);
      if (!items.length || bad) return json({ error: 'Заполните все обязательные поля' }, 400);
      if (dm === 'avito' && !/^https?:\/\/\S*avito\S*$/i.test(link)) return json({ error: 'Вставьте ссылку на карточку товара на Авито' }, 400);
      const n = +(await env.SHOP.get('ordn') || 1000) + 1;
      await env.SHOP.put('ordn', String(n));
      const o = { id: n, uid: user.id, username: user.username || '', items, subtotal, total, promo, discount, fio, phone, city, addr, link, note, delivery: dm, method: dm === 'avito' ? 'avito' : b.method === 'sbp' ? 'sbp' : 'card', status: dm === 'avito' ? 'paid_pending' : 'new', created: Date.now() };
      await put(env, 'order:' + n, o);
      const uo = await kvj(env, 'uo:' + user.id, []); uo.push(n); await put(env, 'uo:' + user.id, uo.slice(-30));
      if (o.status === 'new') { const open = await kvj(env, 'open', []); open.push(n); await put(env, 'open', open); }
      await env.SHOP.put('last:' + user.id, String(Date.now()));
      if (promo) await promoUse(env, user.id, promo, 1);
      if (o.status === 'paid_pending') await notifyManagers(env, o);
      return json({ order: o, pay: await kvj(env, 'pay', {}) });
    }
    if (url.pathname === '/api/order/paid' && req.method === 'POST') {
      const user = await who(req, env);
      if (!user || !env.SHOP) return json({ error: 'Откройте магазин из Telegram' }, 401);
      const { id } = await req.json(), o = await kvj(env, 'order:' + id, null);
      if (!o || o.uid !== user.id) return json({ error: 'Заказ не найден' }, 404);
      if (o.status !== 'new') return json({ error: 'Заказ уже отправлен на проверку' }, 400);
      o.status = 'paid_pending'; await put(env, 'order:' + id, o); await closeOpen(env, id);
      await notifyManagers(env, o);
      return json({ order: o });
    }
    if (url.pathname === '/api/orders/mine') {
      const user = await who(req, env);
      if (!user || !env.SHOP) return json({ error: 'Откройте магазин из Telegram' }, 401);
      const list = (await kvj(env, 'uo:' + user.id, [])).slice(-15).reverse();
      const os = (await Promise.all(list.map(i => kvj(env, 'order:' + i, null)))).filter(Boolean);
      return json({ orders: os.map(o => ({ id: o.id, status: o.status, label: labelOf(o), delivery: o.delivery || 'cdek', total: o.total, method: o.method, track: o.track || '' })), pay: await kvj(env, 'pay', {}) });
    }
    // менеджеры и админы: список заказов и смена статуса
    if (url.pathname.startsWith('/api/staff/')) {
      const user = await who(req, env);
      if (!user || !isStaff(env, user.id)) return json({ error: 'нет доступа' }, 403);
      if (!env.SHOP) return json({ error: 'хранилище KV не подключено' }, 500);
      if (url.pathname === '/api/staff/orders') {
        const n = +(await env.SHOP.get('ordn') || 1000), os = [];
        for (let i = n; i > Math.max(1000, n - 25); i--) { const o = await kvj(env, 'order:' + i, null); if (o) os.push(o); }
        return json({ orders: os });
      }
      if (url.pathname === '/api/staff/order' && req.method === 'POST') {
        const b = await req.json(), r = await act(env, b.id, b.action, String(b.track || '').trim().slice(0, 80));
        return json(r, r.error ? 400 : 200);
      }
    }

    // публичный каталог и фото из хранилища KV
    if (url.pathname === '/api/config') return json({ support: env.SHOP ? ((await kvj(env, 'config', {})).support || '') : '' });
    if (url.pathname === '/api/promos') {
      const now = Date.now(), L = env.SHOP ? await kvj(env, 'promos', []) : [];
      return json(L.filter(p => p.status === 'active' && p.show && (!p.expires || p.expires > now) && (!p.max || p.used < p.max)).map(p => ({ code: p.code, type: p.type, value: p.value, title: p.title, banner: p.banner, expires: p.expires || 0, left: p.max ? p.max - p.used : 0 })));
    }
    if (url.pathname === '/api/promo/check' && req.method === 'POST') {
      const user = await who(req, env);
      if (!user || !env.SHOP) return json({ error: 'Откройте магазин из Telegram' }, 401);
      const b = await req.json(), pr = await priceItems(env, b.items);
      if (pr.error) return json({ error: pr.error }, 400);
      const r = await promoCheck(env, user.id, b.code, pr.total);
      return r.error ? json({ error: r.error }, 400) : json({ code: r.code, discount: r.discount, subtotal: pr.total, total: pr.total - r.discount });
    }
    if (url.pathname === '/api/delivery') return json({ ...DEFAULT_DELIVERY, ...(env.SHOP ? await kvj(env, 'delivery', {}) : {}) });
    if (url.pathname === '/api/products') {
      const all = env.SHOP ? JSON.parse((await env.SHOP.get('products')) || '[]') : [];
      return json(all.filter(p => !p.hidden));
    }
    if (url.pathname.startsWith('/img/')) {
      const n = decodeURIComponent(url.pathname.slice(5));
      const b = env.SHOP && okName(n) ? await env.SHOP.get('img:' + n, 'arrayBuffer') : null;
      return b ? new Response(b, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' } }) : new Response('not found', { status: 404 });
    }

    // запись: только админы из белого списка
    if (url.pathname.startsWith('/api/admin/')) {
      const user = await verify(req.headers.get('X-Init-Data') || '', env.BOT_TOKEN);
      const admins = (env.ADMINS || '').split(',').map(s => s.trim()).filter(Boolean);
      if (!user || !admins.includes(String(user.id))) return json({ error: 'нет доступа' }, 403);
      if (!env.SHOP) return json({ error: 'хранилище KV не подключено' }, 500);
      if (url.pathname === '/api/admin/photo' && req.method === 'POST') {
        const n = url.searchParams.get('name') || '';
        if (!okName(n)) return json({ error: 'плохое имя файла' }, 400);
        const b = await req.arrayBuffer();
        if (!b.byteLength || b.byteLength > 2e6) return json({ error: 'фото больше 2 МБ' }, 400);
        await env.SHOP.put('img:' + n, b);
        return json({ url: '/img/' + n });
      }
      if (url.pathname === '/api/admin/save' && req.method === 'POST') {
        const a = await req.json();
        if (!Array.isArray(a) || a.length > 500) return json({ error: 'плохой список' }, 400);
        const list = a.filter(p => p && p.id && p.cat && p.name && +p.price > 0).map(p => ({
          id: String(p.id), cat: String(p.cat), name: String(p.name), price: +p.price,
          colors: (p.colors || []).map(String), sizes: (p.sizes || []).map(String), photos: (p.photos || []).map(String),
          ...(p.desc ? { desc: String(p.desc) } : {}), ...(p.hidden ? { hidden: true } : {}), ...(p.soldout ? { soldout: true } : {})
        }));
        const old = JSON.parse((await env.SHOP.get('products')) || '[]');
        const keep = new Set(list.flatMap(p => p.photos));
        for (const p of old) for (const f of p.photos || []) if (f.startsWith('/img/') && !keep.has(f)) await env.SHOP.delete('img:' + f.slice(5));
        const oldIds = new Set(old.map(p => p.id));
        const added = list.filter(p => !oldIds.has(p.id)).map(p => p.id);
        if (added.length) {
          const pend = JSON.parse((await env.SHOP.get('pending')) || '[]');
          await env.SHOP.put('pending', JSON.stringify([...new Set([...pend, ...added])]));
        }
        await env.SHOP.put('products', JSON.stringify(list));
        return json({ ok: true, n: list.length });
      }
      if (url.pathname === '/api/admin/config') {
        if (req.method === 'POST') { const b = await req.json(); await put(env, 'config', { support: String(b.support || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) }); }
        return json(await kvj(env, 'config', {}));
      }
      if (url.pathname === '/api/admin/promos') {
        if (req.method === 'POST') {
          const a = await req.json(), old = await kvj(env, 'promos', []);
          if (!Array.isArray(a) || a.length > 100) return json({ error: 'плохой список' }, 400);
          const L = [];
          for (const p of a) {
            const code = String(p.code || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
            if (code.length < 3 || L.some(x => x.code === code)) continue;
            const type = p.type === 'fixed' ? 'fixed' : 'percent', img = String((p.banner || {}).img || '');
            L.push({ code, type, value: Math.max(1, Math.min(type === 'percent' ? 90 : 100000, Math.floor(+p.value || 0))),
              status: ['draft', 'active', 'stopped'].includes(p.status) ? p.status : 'draft', title: String(p.title || '').slice(0, 40),
              banner: { style: String((p.banner || {}).style || 'mono').slice(0, 10), img: img.startsWith('/img/') ? img.slice(0, 200) : '' },
              days: Math.max(0, Math.floor(+p.days || 0)), expires: Math.max(0, Math.floor(+p.expires || 0)), max: Math.max(0, Math.floor(+p.max || 0)),
              perUser: !!p.perUser, show: !!p.show, used: (old.find(x => x.code === code) || {}).used || 0, created: +p.created || Date.now() });
          }
          await put(env, 'promos', L);
        }
        return json(await kvj(env, 'promos', []));
      }
      if (url.pathname === '/api/admin/products') return json(await kvj(env, 'products', []));
      if (url.pathname === '/api/admin/delivery') {
        if (req.method === 'POST') {
          const b = await req.json(), d = {};
          for (const k of Object.keys(DL)) d[k] = { on: !(b[k] && b[k].on === false), note: String((b[k] && b[k].note) || '').slice(0, 300) };
          await put(env, 'delivery', d);
        }
        return json({ ...DEFAULT_DELIVERY, ...(await kvj(env, 'delivery', {})) });
      }
      if (url.pathname === '/api/admin/pay') {
        if (req.method === 'POST') {
          const b = await req.json(), clean = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, String(v).slice(0, 80)]));
          await put(env, 'pay', { card: clean(b.card), sbp: clean(b.sbp) });
        }
        return json(await kvj(env, 'pay', {}));
      }
      if (url.pathname === '/api/admin/state') {
        const pend = JSON.parse((await env.SHOP.get('pending')) || '[]');
        const subs = (await env.SHOP.list({ prefix: 'sub:', limit: 1000 })).keys.length;
        return json({ pending: pend.length, subs });
      }
      if (url.pathname === '/api/admin/queue' && req.method === 'POST') {
        const b = await req.json();
        let pend = b.clear ? [] : JSON.parse((await env.SHOP.get('pending')) || '[]');
        if (Array.isArray(b.ids)) pend = [...new Set([...pend, ...b.ids.map(String)])];
        await env.SHOP.put('pending', JSON.stringify(pend));
        return json({ pending: pend.length });
      }
      if (url.pathname === '/api/admin/announce' && req.method === 'POST') {
        const b = await req.json();
        if (b.first) {
          const pend = JSON.parse((await env.SHOP.get('pending')) || '[]');
          const text = annText(pend, JSON.parse((await env.SHOP.get('products')) || '[]'));
          if (!text) return json({ error: 'очередь пуста' }, 400);
          await env.SHOP.put('ann', text);
        }
        const text = await env.SHOP.get('ann');
        if (!text) return json({ error: 'нет текста рассылки' }, 400);
        const page = await env.SHOP.list({ prefix: 'sub:', limit: 20, cursor: b.cursor || undefined });
        let sent = 0;
        for (const k of page.keys) {
          const r = await tgApi(env, 'sendMessage', { chat_id: k.name.slice(4), text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: KB });
          if (r.ok) sent++; else if (r.status === 403 || r.status === 400) await env.SHOP.delete(k.name);
        }
        const next = page.list_complete ? null : page.cursor;
        if (!next) { await env.SHOP.delete('pending'); await env.SHOP.delete('ann'); }
        return json({ sent, next });
      }
      return json({ error: 'не найдено' }, 404);
    }

    return env.ASSETS.fetch(req);
  }
}