import {Hono} from 'hono';
import {cors} from 'hono/cors';

const app = new Hono();
app.use('/api/*', cors({
  origin: (origin, c) => origin === c.env.ALLOWED_ORIGIN ? origin : 'null',
  allowMethods: ['POST', 'OPTIONS'],
  allowHeaders: ['Content-Type']
}));

// Список моделей, разрешённых для выбора в интерфейсе.
const allowedModels = ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'];

app.post('/api/chat', async c => {
  const body = await c.req.json();
  const question = String(body.question || '').slice(0, 4000);
  const context = String(body.context || '').slice(0, 12000);
  const notes = String(body.notes || '').slice(0, 2000);
  const history = Array.isArray(body.history)
    ? body.history.slice(-12).map(message => ({
        role: message.role === 'assistant' ? 'assistant' : 'user',
        content: String(message.content || '').slice(0, 4000)
      }))
    : [];
  const requestedModel = String(body.model || c.env.AI_MODEL || 'gpt-4o-mini');
  const model = allowedModels.includes(requestedModel)
    ? requestedModel
    : (c.env.AI_MODEL || 'gpt-4o-mini');

  if (!question.trim()) return c.json({ error: 'Введите вопрос.' }, 400);
  if (!c.env.AITUNNEL_API_KEY) {
    return c.json({ error: 'Секрет AITUNNEL_API_KEY не настроен.' }, 503);
  }

  try {
    const upstream = await fetch(
      (c.env.AI_BASE_URL || 'https://api.aitunnel.ru/v1') + '/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + c.env.AITUNNEL_API_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          stream: false,
          max_tokens: 1400,
          messages: [
            {
              role: 'system',
              content: 'Ты — юридический ИИ-помощник игрового сервера Majestic RP Orlando. Используй только предоставленный контекст. Не выдумывай статьи, номера, санкции и цитаты. Если источника недостаточно, прямо сообщи об этом. Разделяй текст нормы и толкование. Рекомендуй сверить актуальную редакцию с первоисточником. Персональные инструкции пользователя: ' + notes
            },
            { role: 'user', content: 'Фрагменты локальной базы:\n' + context },
            ...history,
            { role: 'user', content: question }
          ]
        })
      }
    );
    const data = await upstream.json();
    if (!upstream.ok) {
      return c.json({ error: data?.error?.message || 'Ошибка AI-провайдера.' }, 502);
    }
    return c.json({
      answer: data.choices?.[0]?.message?.content || 'Ответ не получен.',
      model
    });
  } catch {
    return c.json({ error: 'Не удалось связаться с AI-провайдером.' }, 502);
  }
});

export default app;
