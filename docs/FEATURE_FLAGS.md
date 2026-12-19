# Feature Flags и A/B эксперименты (`server/flags.ts`)

Все новые функции выключены по умолчанию (`enabled = 0, rollout_pct = 0` в таблице `feature_flags`), чтобы обновление оставалось обратно совместимым с MVP.

## Полный список флагов (`FEATURE_FLAGS`)

| Ключ | По умолчанию | В клиенте (`Data.features`) | Scope бакетирования | Per-user override | Назначение |
| --- | --- | --- | --- | --- | --- |
| `ff_normalized_store` | `OFF` | Нет | `user` | Нет | Зарезервирован под перенос `spaces.data` в нормализованные таблицы |
| `ff_privacy_v2` | `OFF` | Да | `user` | Да | Настройки приватности и уровни видимости обязательств |
| `ff_friends` | `OFF` | Да | `user` | Да | Друзья (`pending`/`accepted`) и взаимные блокировки |
| `ff_invitations_v2` | `OFF` | Да | `user` | Да | Типизированные приглашения и deep links `t.me/<bot>?startapp=...` |
| `ff_self_verify` | `OFF` | Да | `user` | Да | Самоподтверждение бесплатных личных обязательств до дедлайна |
| `ff_party_v2` | `OFF` | Да | `party` | Да | Пати 2–8, групповые обязательства (`all_or_nothing`/`min_n`/`individual`), nudge |
| `ff_accountability_partner` | `OFF` | Да | `user` | Да | Парный Accountability Partner, подтверждение, конфликт интересов |
| `ff_challenges` | `OFF` | Да | `party` | Да | Челленджи 7/14/21/30 дней, шаблоны, заморозки и лидерборды |
| `ff_streaks_v2` | `OFF` | Да | `user` | Да | Стрики (общий/челлендж), недельная заморозка, вехи 3/7/14/30/100 |
| `ff_reactions` | `OFF` | Да | `party` | Да | Реакции на объекты и жалобы на контент |
| `ff_weekly_report` | `OFF` | Да | `user` | Да | Воскресный Weekly Report, превью и карточка шаринга |
| `ff_weekly_report_llm` | `OFF` | Нет | `user` | Да | Переключение генератора советов (сейчас `StubLlmAdviceGenerator` с rule-based fallback) |
| `ff_notifications_v2` | `OFF` | Да | `user` | Да | Категории подписок (`reminders`, `reactions`, `reports`, `party_activity`) и агрегация |
| `ff_scheduler_v2` | `OFF` | Нет | `user` | Нет | Планировщик фоновых джобов (`scheduled_jobs`) с ретраями |
| `ff_analytics_v2` | `OFF` | Нет | `user` | Нет | Расширенные аналитические события (`events.props`) и Admin-метрики |
| `ff_blob_fs_storage` | `OFF` | Нет | `user` | Нет | Зарезервирован под перенос `files.body` на ФС/S3 |
| `ff_multi_party` | `OFF` | Да | `user` | Да | Разрешение >1 активной пати на пользователя (M:N; без флага лимит = `1`) |
| `exp_social_onboarding` | `OFF` | Да | `user` | Да | A/B-эксперимент социального онбординга |

## Синтаксис переменной окружения `ANT_FLAGS`

- Пусто / не задано — используются значения из таблицы `feature_flags` (по умолчанию `0`).
- `ANT_FLAGS=all` — включает все 18 флагов (если флаг не переведён в `config_json.managed=true` через Admin API).
- `ANT_FLAGS=none` — отключает все флаги: `envFlagEnabled` возвращает `false` для каждого ключа, что работает как **глобальный kill-switch** поверх БД и per-user overrides.
- Список через запятую с префиксом `!` для исключения: например `ANT_FLAGS="all,!ff_multi_party"`. Префикс `!key` всегда имеет наивысший приоритет (принудительный `OFF`).

## Правила вычисления и A/B-экспериментов

Порядок приоритета в `evaluateFeatureFlag(key, ctx)`:
1. **`!key` в `ANT_FLAGS` или `global.enabled === false`:** мгновенный kill-switch. Возвращает `enabled: false, variant: null`, блокирует и процентный сплит, и ручные `user_feature_overrides`.
2. **Персональное переопределение (`user_feature_overrides`):** действует только для 14 флагов из `OVERRIDABLE_FLAGS`. Пользователи с override помечаются `isOverride: true` и **исключаются** из расчёта `control` vs `treatment` в `getAdminExperiments()` (`excludedOverrides`).
3. **Процентный сплит (`rollout_pct` от 0 до 100):**
   - Для `ff_party_v2`, `ff_reactions`, `ff_challenges` используется `bucketScope = 'party'` (ключ `'party:' + partyId`), чтобы вся группа получала одинаковый UX. Для остальных — `bucketScope = 'user'`.
   - Детерминистическое распределение по `SHA-256(key + ':' + hashInput) % 100 < rolloutPct`.
   - **Фиксация экспозиции (`experiment_exposures`):** при первом фактическом запросе не-демо пользователя в `view()` вариант закрепляется в `experiment_exposures`. Если меняется `unit_id` (например, пользователь вступил в другую пати), строка обновляется только под новую единицу сплита.

## Продовая конфигурация пилота (`npm run pilot:flags`)

Для продового пилота предпочтителен **явный allowlist** включённых флагов (новые флаги, добавляемые в код позже, не включатся автоматически):

```bash
ANT_FLAGS="ff_privacy_v2,ff_friends,ff_invitations_v2,ff_self_verify,ff_party_v2,ff_accountability_partner,ff_challenges,ff_streaks_v2,ff_reactions,ff_weekly_report,ff_notifications_v2,ff_scheduler_v2,ff_analytics_v2"
```

Исключённые в пилоте флаги (`false`): `ff_multi_party`, `ff_weekly_report_llm`, `ff_normalized_store`, `ff_blob_fs_storage`.  
Эксперимент `exp_social_onboarding` намеренно не фиксируется в `ANT_FLAGS` и настраивается в SQLite через `npm run pilot:flags`: `enabled=true, rolloutPct=50` (50% / 50%).  
В статистике эксперимента (`getAdminExperiments`):
- Персональные overrides, сотрудники (`admin=true`), `demo`, тестовые аккаунты (`test_*`, `qa_*`, `e2e_*`, `smoke_*`, `loaduser_*`) и настраиваемые `user_id` исключения (`ANT_EXPERIMENT_EXCLUDED_USER_IDS` + таблица `experiment_exclusions` в Admin `A/B`) исключаются из расчёта когорт (`excludedOverrides`, `excludedStaffOrTest`). Список `user_id` исключений по умолчанию пуст, действует **только на аналитику экспериментов** и не даёт никаких дополнительных прав.
- Основная метрика — создание первого обязательства за 24 часа (`activated24h` / `activation24hRate`); дополнительные — вступление в пати (`partyJoined` / `partyJoinRate`) и выполнение первого обязательства (`firstGoalCompleted` / `firstGoalCompletionRate`). При выборке < 30 пользователей в любой когорте выставляется `preliminary = true`.

## Лимиты Party (`server/party.ts`)

| Переменная окружения | По умолчанию | Описание |
| --- | --- | --- |
| `PARTY_MIN_MEMBERS` | `2` | Минимум участников для активного группового обязательства |
| `PARTY_MAX_MEMBERS` | `8` | Максимум участников в пати (верхний предел валидации — `30`) |
| `MAX_ACTIVE_PARTIES_PER_USER` | `1` | Максимум активных пати на пользователя (при `ff_multi_party=true` — минимум `2`) |
