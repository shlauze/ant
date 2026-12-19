# Деплой ANT на Container PaaS (Railway / Render / Fly.io)

ANT работает как единый Node.js 24 процесс (Fastify + `node:sqlite` + фоновые `setInterval`-циклы уведомлений и планировщика).

> **Обязательные ограничения для SQLite:**
> - Запускайте **ровно 1 инстанс** (`numReplicas: 1` на Railway, 1 инстанс на Render, `--ha=false` на Fly.io).
> - Подключите **постоянный том (persistent volume)** к `/app/data` (`ANT_DATA=/app/data`). Без него при каждом редеплое потеряются `ant.sqlite` и `secret.key`.
> - Не включайте auto-stop / scale-to-zero (на Fly.io в `fly.toml` уже задано `auto_stop_machines = "off"` и `min_machines_running = 1`), чтобы фоновые напоминания и планировщик не останавливались.
> - Контейнерный `scripts/docker-entrypoint.sh` при старте от `root` автоматически выдаёт права `node:node` на смонтированный том `/app/data` и сбрасывает привилегии до пользователя `node` через `setpriv`.

## 0. Публикация чистого репозитория на GitHub

```bash
git config user.name "Ваше имя"
git config user.email "you@example.com"
git commit -m "chore: prepare ANT for Container PaaS deployment"
git remote add origin https://github.com/<user>/<repo>.git
git push -u origin main
```

Пилотный allowlist `ANT_FLAGS` (оставляет `exp_social_onboarding` под управлением SQLite на 50/50):

```text
ff_privacy_v2,ff_friends,ff_invitations_v2,ff_self_verify,ff_party_v2,ff_accountability_partner,ff_challenges,ff_streaks_v2,ff_reactions,ff_weekly_report,ff_notifications_v2,ff_scheduler_v2,ff_analytics_v2
```

## 1. Railway (`railway.json`)

1. Создайте проект на Railway и подключите GitHub-репозиторий — `railway.json` подхватится автоматически (`builder: DOCKERFILE`, `numReplicas: 1`, `healthcheckPath: /api/health`).
2. Добавьте **Volume** и укажите точку монтирования `/app/data`.
3. В разделе **Variables** задайте:
   - `ANT_DATA=/app/data`
   - `TRUST_PROXY=1`
   - `ANT_FLAGS=ff_privacy_v2,ff_friends,ff_invitations_v2,ff_self_verify,ff_party_v2,ff_accountability_partner,ff_challenges,ff_streaks_v2,ff_reactions,ff_weekly_report,ff_notifications_v2,ff_scheduler_v2,ff_analytics_v2`
   - `PUBLIC_URL=https://<ваш-домен-railway>` (после генерации домена сделайте redeploy)
   - Опционально: `BOT_TOKEN`, `BOT_NAME`, `WEBHOOK_SECRET` (сгенерируйте через `openssl rand -hex 24`), `GOOGLE_CLIENT_ID`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `ANT_EXPERIMENT_EXCLUDED_USER_IDS`.
4. Примечание по `TRUST_PROXY`: значение `1` доверяет приватным/CGNAT диапазонам (`loopback`, `linklocal`, `uniquelocal`, `100.64.0.0/10`). Если прокси платформы использует публичные IP, укажите их через запятую или (только если прямой доступ к контейнеру закрыт платформой) `TRUST_PROXY=true`.

## 2. Render (`render.yaml`)

1. В Render выберите **New → Blueprint** и укажите репозиторий — `render.yaml` создаст web-сервис (`starter`, `frankfurt`), постоянный диск `ant-data` (5 ГБ, `/app/data`) и `/api/health`.
2. После создания заполните переменные со статусом `sync: false`:
   - `PUBLIC_URL=https://<ваш-сервис>.onrender.com` (или свой домен)
   - При использовании Telegram-бота: `BOT_TOKEN`, `BOT_NAME`, `WEBHOOK_SECRET` (сгенерируйте вручную через `openssl rand -hex 24`; не используйте base64-автогенерацию, так как webhook проверяет `/^[a-zA-Z0-9_-]{24,128}$/`).
   - Опционально: `GOOGLE_CLIENT_ID`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `ANT_EXPERIMENT_EXCLUDED_USER_IDS`.

## 3. Fly.io (`fly.toml`)

1. Замените `app = "ant-commitment"` в `fly.toml` на глобально уникальное имя приложения.
2. Задайте секреты и домен:
   ```bash
   fly secrets set PUBLIC_URL="https://<app-name>.fly.dev"
   # При подключении Telegram-бота:
   fly secrets set BOT_TOKEN="<token>" BOT_NAME="<bot_username>" WEBHOOK_SECRET="$(openssl rand -hex 24)"
   ```
3. Задеплойте **строго в один Machine** (`--ha=false` обязателен для SQLite):
   ```bash
   fly deploy --ha=false
   ```

## 4. Чек-лист после первого запуска

1. Проверьте healthcheck: `curl -i https://<домен>/api/health` → `200 {"ok":true}`.
2. В shell контейнера примените пилотные флаги в SQLite (включает 50/50 `exp_social_onboarding`):
   ```bash
   npm run pilot:flags
   ```
3. Зарегистрируйте свой аккаунт в веб-интерфейсе и выдайте права администратора:
   ```bash
   npm run admin -- <login>
   ```
4. Если заданы `PUBLIC_URL`, `BOT_TOKEN`, `WEBHOOK_SECRET`, подключите Telegram webhook:
   ```bash
   npm run webhook
   ```
5. Настройте регулярное резервное копирование **обоих** файлов:
   - онлайн-копия БД: `npm run backup` (пишет проверенный `.sqlite` в `/app/data/backups/`);
   - ключ шифрования: `/app/data/secret.key` (или `ANT_KEY_FILE`) — храните **отдельно** с правами `0600`. Без него восстановить `ant.sqlite` невозможно.
