# ORLANDO Legal

Самостоятельная статическая версия справочника Majestic RP Orlando. Существующий Dallas RP helper и `app.py` сохранены.

## Публикация на GitHub Pages

1. Открой **Settings → Pages**.
2. В разделе Build and deployment выбери **Deploy from a branch**.
3. Выбери ветку `main` и папку `/ (root)`.
4. Сохрани настройки. Сайт будет доступен по адресу `https://mcmickyy.github.io/majestic/`.

## Законодательная база

Сайт читает `data/laws.json`. В репозитории пока находится только каркас категорий: он не содержит подтверждённых текстов законов Orlando. Не публикуй непроверенные статьи как действующие нормы.

Формат статьи:

```json
{
  "num": "номер по первоисточнику",
  "title": "Название",
  "text": "Дословный текст",
  "punishment": "",
  "notes": "",
  "sourceUrl": "https://forum.majestic-rp.ru/..."
}
```

## Импорт публичных тем

Требуется Node.js и Playwright:

```bash
npm install playwright
npx playwright install chromium
FORUM_URLS="https://forum.majestic-rp.ru/threads/ПУБЛИЧНАЯ-ТЕМА/" node scripts/fetch-laws.mjs
```

Скрипт извлекает текст доступных публичных тем XenForo. Он не обходит авторизацию, CAPTCHA или закрытые разделы. Импортированные темы попадают в массив `decrees` как непроверенные записи; вручную классифицируй их и проверь редакцию, полноту, дату и первоисточник.

## ИИ-помощник

GitHub Pages не может безопасно хранить секретный API-ключ. Для чата используется Cloudflare Worker:

1. Создай Worker и выполни `npm install` в каталоге `worker`.
2. Установи секрет: `npx wrangler secret put AITUNNEL_API_KEY`.
3. Разверни: `npx wrangler deploy`.
4. Укажи URL Worker в `config.json` в поле `aiProxyUrl` и проверь точное значение `ALLOWED_ORIGIN` в `worker/wrangler.toml`.

Не вставляй ключ Majestic или AITUNNEL в HTML, JavaScript, JSON или публичные коммиты. Ключи, уже опубликованные в переписке или репозитории, лучше перевыпустить.

## Примечание

Проект не является официальным ресурсом Majestic RP. Юридические решения следует принимать только после сверки с действующей публикацией сервера.
