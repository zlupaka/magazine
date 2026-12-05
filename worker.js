export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'POST' && url.pathname === '/webhook') {
      const u = await req.json();
      const m = u.message;
      if (m && m.text && m.text.startsWith('/start')) {
        await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: m.chat.id,
            text: 'Добро пожаловать в магазин 👋\nНажмите кнопку, чтобы открыть каталог.',
            reply_markup: { inline_keyboard: [[
              { text: 'Открыть магазин', web_app: { url: 'https://magazine.romveselov14.workers.dev' } }
            ]] }
          })
        });
      }
      return new Response('ok');
    }
    return env.ASSETS.fetch(req);
  }
}
