# Runbook эксплуатации ANT

## 1. Конфигурация и окружение

Основные переменные (`.env.example`):

| Переменная | По умолчанию | Описание |
| --- | --- | --- |
| `PORT` | `4173` | Порт HTTP-сервера Fastify |
| `HOST` | `127.0.0.1` | Адрес биндинга (`0.0.0.0` в контейнере или LAN) |
| `ANT_DATA` | `./data` | Каталог с `ant.sqlite`, `secret.key` (если не задан `ANT_KEY_FILE`) и `backups/` |
| `ANT_KEY_FILE` | _(пусто)_ | Отдельный путь к 32-байтному ключу AES-256-GCM (рекомендуется в проде хранить отдельно от бэкапа БД) |
| `TRUST_PROXY` | _(пусто)_ | `1` за доверенным локальным/внутренним reverse proxy для корректного rate-limit по `X-Forwarded-For` |
| `PUBLIC_URL` | _(пусто)_ | Публичный HTTPS URL приложения (`https://example.com`) |
| `BOT_TOKEN` | _(пусто)_ | Токен Telegram-бота (BotFather) |
| `BOT_NAME` | _(пусто)_ | Username бота для генерации `t.me/<bot>?startapp=...` |
| `WEBHOOK_SECRET` | _(пусто)_ | Секрет Telegram Webhook (24–128 символов `[a-zA-Z0-9_-]`) |
| `ANT_DOMAIN` | _(пусто)_ | Домен для `compose.yaml` и `Caddyfile` |
| `ANT_FLAGS` | _(пусто)_ | Переключатель флагов (см. [FEATURE_FLAGS.md](FEATURE_FLAGS.md)) |

## 2. Запуск и деплой

### Локально (Node >= 24)
```bash
npm ci
npm run build
ANT_FLAGS="all,!ff_multi_party" npm start
```

### Docker Compose + Caddy (`compose.yaml`, `Caddyfile`, `Dockerfile`)
- В `.env` задать `ANT_DOMAIN`, `BOT_TOKEN`, `BOT_NAME`, `WEBHOOK_SECRET` (и при необходимости `ANT_FLAGS`).
- Контейнер `ant` запускается под пользователем `node` с `cap_drop: ALL`, `no-new-privileges:true` и томом `ant_data:/app/data`.
- Caddy автоматически выпускает TLS-сертификаты и проксирует `ant:4173` с заголовком `Strict-Transport-Security`.

```bash
docker compose up -d --build
```

### Container PaaS (Railway / Render / Fly.io)
Готовые манифесты `railway.json`, `render.yaml`, `fly.toml` и скрипт прав тома `scripts/docker-entrypoint.sh` описаны в [DEPLOY_PAAS.md](DEPLOY_PAAS.md).

### Healthcheck
- `GET /api/health` проверяет `SELECT 1` в SQLite и отвечает `200 {"ok":true}` либо `503 {"ok":false}`.

## 3. Telegram Webhook и администратор

- Подключение webhook после поднятия HTTPS-домена:
  ```bash
  npm run webhook
  ```
- Выдача / снятие прав администратора:
  ```bash
  npm run admin -- <login>
  npm run admin -- <login> remove
  ```

## 4. Резервное копирование и восстановление

### Создание бэкапа (`server/backup.ts`)
```bash
npm run backup
```
Скрипт выполняет горячую копию через `node:sqlite` `backup(db, file)` в `$ANT_DATA/backups/ant-<timestamp>.sqlite` и запускает `PRAGMA integrity_check`.

> **Критично:** `spaces.data` и `files.body` зашифрованы ключом `secret.key` (`ANT_KEY_FILE`). Без этого ключа файл `.sqlite` восстановить невозможно. Резервируйте ключ отдельно с правами `0600`.

### Восстановление
1. Остановите процесс `server/main.ts`.
2. Убедитесь, что старые `-wal` / `-shm` файлы удалены.
3. Поместите проверенный `.sqlite` на место `$ANT_DATA/ant.sqlite` и убедитесь в наличии соответствующего `secret.key` / `ANT_KEY_FILE`.
4. Запустите сервер и проверьте `GET /api/health`.

## 5. Реагирование на инциденты и модерация

### Экстренное отключение фичи (Kill-Switch)
- **Без рестарта:** через вкладку Admin в UI или `POST /api/do` (`action: 'featureFlag', key: '<flag>', enabled: false, rolloutPct: 0`). Обновляет строку с `config_json: {"managed":true}` и моментально выключает фичу и для сплита, и для overrides.
- **Через окружение (с рестартом):** добавить `!ключ_флага` в `ANT_FLAGS` (или `ANT_FLAGS=none`) и перезапустить сервис.

### Модерация контента и исключения аналитики A/B
Действия через Admin UI / `POST /api/do`:
- `reportReview`: разбор жалобы (`decision: 'resolved' | 'dismissed'`, `hide: true | false` для одновременного скрытия).
- `contentHide` / `contentRestore`: независимое принудительное скрытие/восстановление объекта (`goal`, `group_commitment`, `challenge`, `challenge_checkin`) с сохранением оригинала для апелляции и записью модератора/причины/времени.
- `block` (админ-блокировка аккаунта с запретом новых обязательств/инвайтов) и пользовательская блокировка (`userBlock` / `userUnblock`).
- `experimentExclude`: добавление или снятие `user_id` команды/QA из статистики экспериментов во вкладке `A/B` (также можно задать через переменную `ANT_EXPERIMENT_EXCLUDED_USER_IDS` через запятую). Список по умолчанию пуст и **не выдаёт никаких прав доступа**.

### Очередь задач и фоновые циклы (`server/main.ts`, `server/scheduler.ts`)
- `maintain()`: раз в **30 сек** — очистка истёкших `sessions`, `dedup`, `receipts`, старых demo-spaces, неиспользуемых `files`, вызов `tick` и чистка `scheduled_jobs` старше 14 дней (`purgeOldJobs`).
- `deliver()`: раз в **2 сек** — отправка очереди уведомлений (Telegram / Web Push).
- `runDueJobs()`: раз в **5 сек** — выборка задач пачками по `25`, `staleLockMs = 120000` (2 мин), ретраи с экспоненциальной задержкой (`30s * 2^attempt`, потолок `6ч`, до `max_attempts = 5`, затем статус `dead`).

### Откат миграций БД
При необходимости откатить миграции после остановки сервера вызовите `rollbackMigration(db, targetVersion)` (например, до версии `0`..`3`). Подробнее — в [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

## 6. Чек-лист перед продовым пилотом и проверки

1. Создайте и проверьте резервную копию (`npm run backup`), убедитесь в наличии `secret.key` / `ANT_KEY_FILE`.
2. Примените пилотную конфигурацию флагов в SQLite (`npm run pilot:flags` — выставляет 13 готовых флагов в `ON`, `exp_social_onboarding` в `50%`, `ff_normalized_store`/`ff_multi_party`/`ff_weekly_report_llm`/`ff_blob_fs_storage` в `OFF`).
3. Задайте в `.env` явный allowlist `ANT_FLAGS` (без `all` и без `exp_social_onboarding`, см. [FEATURE_FLAGS.md](FEATURE_FLAGS.md)).
4. Запустите все автоматические и браузерные проверки (включая мобильный viewport `390×844`):

```bash
npm run check
npm run test:pilot
npm run qa
ANT_FLAGS="ff_privacy_v2,ff_friends,ff_invitations_v2,ff_self_verify,ff_party_v2,ff_accountability_partner,ff_challenges,ff_streaks_v2,ff_reactions,ff_weekly_report,ff_notifications_v2,ff_scheduler_v2,ff_analytics_v2" npm run qa
npm run test:load
```
