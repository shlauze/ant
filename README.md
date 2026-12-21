<div align="center">

<img src="public/ant.svg" width="144" alt="ANT Logo" />

# ANT — Не откладывай. Обязуйся. Сделай.

**Приложение личной и социальной ответственности: Telegram Mini App + PWA + бот-уведомитель в одном процессе Node.js 24.**

[![CI](https://github.com/shlauze/ant/actions/workflows/ci.yml/badge.svg)](https://github.com/shlauze/ant/actions/workflows/ci.yml)
![Node.js >= 24](https://img.shields.io/badge/Node.js-%3E%3D24-339933?logo=nodedotjs&logoColor=white)
![Fastify 5](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![SQLite AES-256-GCM](https://img.shields.io/badge/SQLite-AES--256--GCM-003B57?logo=sqlite&logoColor=white)
![i18n RU/KZ/EN](https://img.shields.io/badge/i18n-RU%20%7C%20KZ%20%7C%20EN-B8FF2E)
![Deploy](https://img.shields.io/badge/Deploy-Docker%20%7C%20Railway%20%7C%20Render%20%7C%20Fly.io-0B0B0F)

<br />

<img src="docs/assets/dashboard-desktop.png" width="900" alt="ANT — главный экран (Electric Lime UI, Desktop)" />

</div>

---

## EN · Overview

**ANT** is a self-hostable personal and social accountability app built as a **Telegram Mini App, installable PWA, and Telegram notification bot** inside a single **Node.js 24 + Fastify 5 + SQLite + React 19** process — zero external queues or Redis required for the pilot stage.

- **Voluntary commitment contracts:** fixed deadline, clear success criteria, immutable terms after activation, and proof verification via text, HTTPS links, WebP photos (`sharp`), or sanitized PDFs (`pdf-lib`).
- **3 accountability modes:** `Solo` (self-verify), `Friend / Partner` (peer review & accountability partner), and `Party 2–8` (group commitments with `all_or_nothing` / `min_n` / `individual` rules + 7–30 day challenges).
- **Calm retention & privacy:** quiet hours, 4 notification categories, frequency cap, weekly reports, streaks with weekly freezes, per-commitment visibility (`private` / `partner` / `friends` / `party` / `link`), failure masking, and mutual blocking.
- **Security by design:** AES-256-GCM encryption for SQLite state and uploaded files (`secret.key` / `ANT_KEY_FILE`), strict CSP, Telegram `initData` HMAC-SHA-256 with anti-replay, `scrypt` password hashing, CSRF origin check, IDOR guards, and non-root Docker runtime.
- **Pilot scope:** localized in **RU / KZ / EN**, zero payments, zero penalties, and ready-to-deploy manifests for **Railway**, **Render**, **Fly.io**, and **Docker Compose + Caddy**.

---

## Почему ANT

В обычном списке дел задачу легко бесконечно переносить на «завтра» — без последствий и без ощущения завершённости. **ANT** переводит обещание в понятный цикл добровольного контракта:

**Создать за 30 секунд → Зафиксировать условия → Сдать доказательство → Получить подтверждение → Сохранить ритм**

Принцип продукта — **Performance × Discipline × Social Accountability**: без чувства вины, тёмных паттернов, манипуляций и денежных штрафов.

## Интерфейс

<div align="center">

| Тёмная тема · Electric Lime | Светлая тема | Фиксация условий перед стартом |
| :---: | :---: | :---: |
| <img src="docs/assets/mobile-dark.png" width="240" alt="ANT mobile dark theme" /> | <img src="docs/assets/mobile-light.png" width="240" alt="ANT mobile light theme" /> | <img src="docs/assets/commitment-review.png" width="240" alt="ANT commitment review sheet" /> |

</div>

## Три уровня ответственности

| Режим | Как работает проверка | Размер | Приватность по умолчанию | Оплата / штрафы |
| --- | --- | --- | --- | --- |
| **Solo · Self Verify** | Самостоятельное закрытие бесплатной личной цели до дедлайна | 1 человек | `private` (только я) | Бесплатно, без штрафов |
| **Friend / Partner · Peer Review** | Проверка другом по одноразовому инвайту или парным Accountability Partner | 2 человека | Настраивается на уровне цели | Бесплатно, без штрафов |
| **Party 2–8 & Challenges 7–30d** | Групповые обязательства (`all_or_nothing` / `min_n` / `individual`), челленджи и лидерборды | 2–8 участников | Учитывает `hideFailures` и `hideTitles` | Бесплатно, без штрафов |

## Ключевые возможности

### Базовый контур MVP
- **Аккаунты и быстрый старт:** вход через Telegram Mini App (`initData` HMAC-SHA-256 с защитой от replay и подделки), регистрация/вход по логину и паролю (`scrypt`), мгновенный гостевой демо-режим без регистрации, полное удаление аккаунта.
- **Обязательства и расписания:** однократные и повторяющиеся (`Schedule` с ISO-днями и DST-безопасной таймзоной), паузы на 24 часа, продление, апелляции и эскалация.
- **Доказательства:** текст, HTTPS-ссылки, фото с перекодированием в WebP через `sharp`, проверенный PDF через `pdf-lib` с блокировкой опасных ключей/действий (`JS`, `OpenAction`, `Launch`, `EmbeddedFiles`, `XFA`).
- **Проверка и модерация:** Peer Review по одноразовому коду, эскалация модератору/администратору, аудит-лог.
- **Уведомления и PWA:** внутренняя лента, Telegram-бот (`grammy` webhook), Web Push foundation (`sw.js` + `VAPID_*`), предсжатые Brotli/Gzip ассеты и отдельный лендинг `/about`.

### Социальный контур (за feature flags)
- **Privacy Settings & Policy Layer (`ff_privacy_v2`):** уровни видимости `private` / `partner` / `friends` / `party` / `link`, переопределение на уровне цели, скрытие провалов и маскировка названий в едином серверном слое (`server/policy.ts`).
- **Friends & Blocking (`ff_friends`):** заявки (`pending` / `accepted`), взаимная блокировка с абсолютным приоритетом во всех лентах, обзорах и инвайтах.
- **Invitations v2 (`ff_invitations_v2`):** типизированные приглашения (`friend`, `party`, `partner`, `group_commitment`, `challenge`), Telegram deep links `t.me/<bot>?startapp=...`, атрибуция, лимиты (10/день, 5 активных одного типа).
- **Self Verify (`ff_self_verify`):** самостоятельное подтверждение бесплатных личных обязательств до дедлайна (учитывается отдельно в аналитике).
- **Party v2 & Group Commitments (`ff_party_v2`, опц. `ff_multi_party`):** группы 2–8 участников, роли `owner`/`member`, передача владения, закрытие пати, режимы `all_or_nothing` / `min_n` / `individual`, корректный учёт выхода участника (`left`), nudge отстающим ≤ 1 раза в сутки.
- **Accountability Partner (`ff_accountability_partner`):** парное партнёрство, просмотр видимых целей, подтверждение/отклонение с комментарием, проверка конфликта интересов.
- **Challenges 7–30 дней (`ff_challenges`):** `daily_checkin`, `cumulative`, `party_team`, 6 встроенных шаблонов (7/14/21/30 дней), заморозки (`maxFreezes`), приватный лидерборд.
- **Streaks v2 (`ff_streaks_v2`):** общий и челлендж-стрик в таймзоне пользователя, еженедельная заморозка, вехи `3 / 7 / 14 / 30 / 100`.
- **Reactions & Content Moderation (`ff_reactions`):** 7 реакций с быстрыми фразами, агрегированные уведомления, жалобы на контент и принудительное скрытие/восстановление модератором.
- **Weekly Report (`ff_weekly_report`, опц. `ff_weekly_report_llm`):** воскресный вечерний отчёт по локальному времени, превью текущей недели, карточка шаринга, rule-based советы (с интерфейсом и fallback под LLM).
- **Notifications v2 (`ff_notifications_v2`):** подписки по 4 категориям (`reminders`, `reactions`, `reports`, `party_activity`), обязательные системные уведомления, тихие часы и агрегация.
- **Scheduler v2, Admin Metrics & A/B (`ff_scheduler_v2`, `ff_analytics_v2`, `exp_social_onboarding`):** идемпотентная очередь задач с экспоненциальным backoff, когортный completion rate (`solo`/`friend`/`party`), `D1`/`D7`/`D30`, K-factor, процентный сплит экспериментов (user/party scope), per-user overrides и исключения для QA/команды.

### Безопасность и надёжность
- **Шифрование данных на диске:** состояние `spaces.data` и бинарные файлы `files.body` шифруются `AES-256-GCM` ключом `secret.key` (или внешним `ANT_KEY_FILE`).
- **Защита веб-периметра:** строгий `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `HSTS` на HTTPS, CSRF-проверка `Origin` + `X-Ant: 1`, `@fastify/rate-limit`, защита от IDOR на файлах и действиях.
- **Контейнерная гигиена:** `scripts/docker-entrypoint.sh` выставляет права на смонтированный том `/app/data` и сбрасывает привилегии на непривилегированного пользователя `node` (`setpriv`), корректный graceful shutdown по `SIGTERM`/`SIGINT`.

## Архитектура

```mermaid
flowchart LR
    Client["Telegram Mini App / PWA / Landing (/about)"] --> Edge["Edge HTTPS Proxy (Railway / Render / Fly.io / Caddy)"]
    Edge --> Server["Node.js 24 + Fastify 5"]
    subgraph Core["Single-Process Runtime"]
        Server --> Policy["Policy Layer & Feature Flags / A/B"]
        Server --> Loops["Background Loops: maintain / deliver / scheduler"]
    end
    Policy --> DB["SQLite WAL + AES-256-GCM (/app/data)"]
    Loops --> DB
    Loops --> TG["Telegram Bot API (grammY)"]
```

## Быстрый старт за 30 секунд

Требуется **Node.js >= 24**.

```bash
git clone https://github.com/shlauze/ant.git
cd ant
npm install
cp .env.example .env
npm run dev
```

Приложение откроется на `http://127.0.0.1:4173` (лендинг — `/about`). Демо-режим работает сразу без регистрации и без настройки Telegram-бота.

Запуск с 13 готовыми пилотными feature flags (без `ff_multi_party`, `ff_weekly_report_llm`, `ff_normalized_store`, `ff_blob_fs_storage`):

```bash
ANT_FLAGS="ff_privacy_v2,ff_friends,ff_invitations_v2,ff_self_verify,ff_party_v2,ff_accountability_partner,ff_challenges,ff_streaks_v2,ff_reactions,ff_weekly_report,ff_notifications_v2,ff_scheduler_v2,ff_analytics_v2" npm start
```

## Деплой в продакшен

Проект рассчитан на **single-node деплой с постоянным томом** в `/app/data` (`ANT_DATA=/app/data`, 1 инстанс / 1 replica). Подробные инструкции — в [docs/DEPLOY_PAAS.md](docs/DEPLOY_PAAS.md) и [docs/RUNBOOK.md](docs/RUNBOOK.md).

| Платформа | Конфиг в репозитории | Ключевые параметры |
| --- | --- | --- |
| **Railway** | [`railway.json`](railway.json) | `DOCKERFILE`, `numReplicas: 1`, Volume `/app/data`, `/api/health` |
| **Render** | [`render.yaml`](render.yaml) | Blueprint, `starter`, 5 ГБ Disk `/app/data`, `PORT=10000`, `sync: false` для секретов |
| **Fly.io** | [`fly.toml`](fly.toml) | Volume `3gb` `/app/data`, `auto_stop_machines = "off"`, запуск строго `fly deploy --ha=false` |
| **VPS (Docker Compose + Caddy)** | [`compose.yaml`](compose.yaml), [`Caddyfile`](Caddyfile) | `user: "node"`, `cap_drop: ALL`, автоматический HTTPS, `depends_on: service_healthy` |

После первого деплоя выполните в shell контейнера `npm run pilot:flags` (включает 50/50 эксперимент `exp_social_onboarding` в SQLite), `npm run admin -- <login>` и (при наличии `BOT_TOKEN` + `WEBHOOK_SECRET`) `npm run webhook`.

## Скрипты и проверка качества

| Команда | Назначение |
| --- | --- |
| `npm run dev` | Сборка фронтенда (`tsc` + `vite` + `precompress`) и запуск сервера |
| `npm run build` | Проверка типов TypeScript, сборка Vite и предсжатие Brotli/Gzip |
| `npm start` | Запуск `server/main.ts` с `.env` |
| `npm test` | 55 unit/integration-тестов (`node --test tests/*.test.ts`) |
| `npm run check` | Полная проверка: `build`, `test`, `test:flow`, `test:composer`, `test:languages`, `test:reliability`, `test:csp` |
| `npm run test:pilot` | E2E Playwright-сценарии пилотных модулей (Challenges, Reactions, Weekly Report, Admin A/B) |
| `npm run test:landing` | Проверка лендинга `/about` (CSP, WCAG dark/light, 7 viewport, RU/EN/KZ) |
| `npm run test:load` | Нагрузочный тест на 1 000 одновременных пользователей (`tests/load.mjs`) |
| `npm run pilot:flags` | Применение пилотного пресета feature flags в SQLite |
| `npm run admin -- <login> [remove]` | Выдача или снятие прав администратора в `live` space |
| `npm run webhook` | [Telegram](docs/TELEGRAM.md) · ручная регистрация webhook для своего сервера. Railway настраивает его при старте. |
| `npm run backup` | Онлайн-бэкап SQLite (`node:sqlite` backup + `PRAGMA integrity_check`) |

## Документация

- [Деплой на Container PaaS (Railway / Render / Fly.io)](docs/DEPLOY_PAAS.md)
- [Runbook эксплуатации](docs/RUNBOOK.md)
- [Схема БД и миграции](docs/DATABASE_SCHEMA.md)
- [Feature flags и A/B эксперименты](docs/FEATURE_FLAGS.md)
- [Сценарии Push-уведомлений](docs/PUSH_SCENARIOS.md)
- [Известный технический долг](docs/KNOWN_DEBT.md)
- [Product Brief](PRODUCT-BRIEF.md) · [MVP Spec](MVP-SPEC.md) · [Benchmark](BENCHMARK.md)

## Статус проекта

Пилотная версия (`v1.0.0`): функциональность полностью работает локально и готова к Container PaaS / VPS деплою. Пост-пилотная дорожная карта (нормализация `spaces.data`, вынос медиафайлов в объектное хранилище, реальный LLM-адаптер для Weekly Report и серверный `web-push`) зафиксирована в [docs/KNOWN_DEBT.md](docs/KNOWN_DEBT.md).
