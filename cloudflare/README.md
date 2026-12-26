# Garden — перенос Telegram-бота на Cloudflare Workers

Исходный проект: twotwoclo-hash/garden, commit 5a186a488e0728e6c42ed6bc6b932e84cc69c8d8.
Версия Render остается в корне репозитория как резерв для отката. Не удалять Render до проверки нового бота.

## Что сохранено

- Команды /start, /ping, /cert, /cancel, кнопка «🧾 Получить сертификат».
- Два шага: номинал, номер. PDF с двумя страницами, номиналом, датой + 3 календарных месяца и номером.
- Размеры страниц, позиции, шрифты и цвета заполняемых полей; имя `сертификат_#номер.pdf`.
- Сумма максимум 12 цифр, номер максимум 24 цифры (новая защита от выхода за размер поля).
- Дата по Москве (UTC+3). Дата на Render зависела от часового пояса процесса.
- Фоновым изображениям назначено JPEG-качество 95 без уменьшения разрешения; PDF около 2.2 МБ вместо 8.3 МБ.
- Состояние диалога в SQLite-backed Durable Object по каждому чату/пользователю, защита от повторной доставки обновлений (последние 64 ID). При неясном результате сетевой отправки абсолютная гарантия отсутствия дублей невозможна.
- Защита входящих webhook-запросов секретным заголовком Telegram.

## Деплой без Git-интеграции (Windows / PowerShell)

Нужен Node.js (современный LTS), аккаунт Cloudflare. Из архива скопировать папку cloudflare/ в корень существующего репозитория. Оригинальные файлы не заменяются. Открыть PowerShell в корне репозитория:

```powershell
cd cloudflare
npm ci
npm test
npx wrangler login
npx wrangler deploy
```

Wrangler выведет адрес Worker вида `https://garden-certificates.<ваш-поддомен>.workers.dev`.
Worker можно также подключить к GitHub через Workers & Pages → Create application → GitHub: root directory `cloudflare`, deploy command `npx wrangler deploy`, Worker name `garden-certificates`. При наличии существующего Worker name должен совпасть с wrangler.toml.

Настроить два **секрета**, не добавляя их в Git:

```powershell
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
```

В первый секрет вставить существующий токен Telegram из Render Environment. Для второго сгенерировать случайное значение: 32+ символов A-Z, a-z, 0-9, _ или -. Сохранить его в надежном менеджере паролей для переключения webhook. Можно создать случайный секрет в PowerShell с помощью Node:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Доступ сотрудников

Бот работает в личных чатах. Задайте через `npx wrangler secret put ADMIN_USER_ID` числовой Telegram ID администратора, а через `npx wrangler secret put WEBHOOK_URL` точный адрес webhook на Worker. До назначения администратора выдача закрыта. При первом сообщении бот сверит адрес и включит callback_query.

Сотрудник нажимает «Запросить доступ». Администратор сверяет ID, разрешает или отклоняет заявку. Команда /access показывает активные разрешения и заявки. После отказа или отзыва новый запрос возможен через час. Доступ и диалоги сохраняются в Durable Object garden-access-v1. Не удаляйте namespace при обновлении.

Дополнительно можно ограничить список допустимых ID сотрудников:
```powershell
npx wrangler secret put ALLOWED_USER_IDS
```
Ввести Telegram user ID через запятую. Одобрение администратора требуется и без этого секрета.
Проверить, что `https://...workers.dev/health` возвращает OK.

## Переключение Telegram без потери ожидающих обновлений

1. Сохранить прежний адрес Render и иметь доступ к его настройкам.
2. Убедиться, что на Render никто не оформляет сертификат прямо сейчас: старое незавершенное состояние хранилось только в памяти и не переносится.
3. Остановить/приостановить старый сервис Render, **не удаляя его**. Иначе он может вновь зарегистрировать свой webhook при запуске.
4. В этой же папке установить локальные временные переменные через PowerShell, не передавать значения в чат и не сохранять в файлы:
```powershell
$env:BOT_TOKEN = [System.Net.NetworkCredential]::new("", (Read-Host "BOT_TOKEN" -AsSecureString)).Password
$env:WEBHOOK_SECRET = [System.Net.NetworkCredential]::new("", (Read-Host "WEBHOOK_SECRET" -AsSecureString)).Password
node scripts/webhook.mjs info
node scripts/webhook.mjs set https://garden-certificates.<ваш-поддомен>.workers.dev/webhook
Remove-Item Env:BOT_TOKEN
Remove-Item Env:WEBHOOK_SECRET
```
Скрипт проверяет health и секрет Worker перед сменой webhook. Параметры: max_connections=1, drop_pending_updates=false, только message.
Один Telegram-бот может иметь только один активный webhook.

5. В Telegram выполнить /ping, /start, сгенерировать тестовый сертификат. Проверить открытие PDF, обе страницы, поля. Использовать тестовый номер, не предназначенный для действительной выдачи.
6. Проверить getWebhookInfo (скрипт info) и Cloudflare Workers Logs; только после проверки можно отказываться от старого Render. До этого не удалять его.

## Откат

Возобновить Render; приложение автоматически регистрирует свой прежний WEBHOOK_URL при запуске. Проверить /ping и getWebhookInfo. Если ранее вы ограничили доступ или поменяли секреты, не менять токен бота при откате. Не запускать одновременно два сервиса, которые автоматически переключают webhook.

## Шаблон

Готовый `assets/certificate.pdf` и `src/template-meta.json` уже входят в поставку. Для обновления шаблона положить новый `sert_temp.pdf` в корень репозитория и выполнить из корня:

```powershell
python -m pip install "PyMuPDF==1.26.6" fonttools
python cloudflare/scripts/prepare_template.py "C:\Fonts\Baskerville10Pro.ttf"
cd cloudflare
npm test
npx wrangler deploy
```
Укажите свой путь к Baskerville10Pro.ttf. Полный файл нужен только при подготовке шаблона. В PDF встроены цифры, пробел, точка и знак #. Номинал и дата центрируются по ширине символов. Если дизайн изменится, обновите координаты и центры полей в скрипте и проверьте пробный PDF.

## Проверки

- `npm test`: локальные тесты логики и PDF, 4 теста.
- `npx wrangler deploy --dry-run`: успешная сборка с Durable Object и PDF.
- PDF открыт PyMuPDF: сравнение размеров обеих страниц и координат всех полей с исходной реализацией пройдено.
- Полный запуск Cloudflare runtime/Telegram с реальным токеном требует аккаунта и деплоя; локальный `wrangler dev` заблокирован ограничениями текущей среды (ошибка uv_interface_addresses). Время CPU на бесплатном плане нужно проверить в реальных логах.
- Бесплатный план Cloudflare Workers имеет небольшой предел CPU на запрос (10 мс), поэтому PDF подготовлен заранее и Worker меняет только три фиксированных поля. Низкий объём запросов сам по себе не гарантирует прохождение CPU-лимита; при превышениях проверить логи и оптимизацию до отключения Render.
