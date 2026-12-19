# Схема базы данных и миграции

ANT использует **SQLite** (встроенный `node:sqlite`) с журналом **WAL**, таймаутом блокировок `busy_timeout=5000` и затиранием удалённых страниц (`secure_delete=ON`).

## Шифрование и хранение

- Ключ шифрования (`secret.key` в каталоге `ANT_DATA` либо путь из `ANT_KEY_FILE`, 32 байта, права `0600`) генерируется автоматически при первом старте.
- `spaces.data` и `files.body` шифруются **AES-256-GCM** (`seal` / `open` с 12-байтным IV, 16-байтным AuthTag и AAD-контекстом `'space:' + id` или `'file:' + id`).
- Токены сессий (`sessions.hash`) и ключи идемпотентности (`receipts.key`) хранятся как `SHA-256` дайджесты.

## ER-диаграмма

```mermaid
erDiagram
    SPACES {
        TEXT id PK
        BLOB data
        INTEGER modified
    }
    SESSIONS {
        TEXT hash PK
        TEXT space
        TEXT uid
        INTEGER expires
    }
    RECEIPTS {
        TEXT key PK
        TEXT uid
        TEXT fingerprint
        TEXT result
        INTEGER expires
    }
    DEDUP {
        TEXT key PK
        INTEGER expires
    }
    FILES {
        TEXT id PK
        TEXT space
        TEXT uid
        INTEGER at
        TEXT meta
        TEXT digest
        BLOB body
        INTEGER used
        TEXT storage
        TEXT blob_path
    }
    EVENTS {
        INTEGER id PK
        INTEGER at
        TEXT name
        TEXT uid
        TEXT target
        TEXT mode
        TEXT category
        TEXT source
        TEXT props
    }
    SCHEMA_MIGRATIONS {
        INTEGER version PK
        TEXT name
        INTEGER applied_at
    }
    FEATURE_FLAGS {
        TEXT key PK
        INTEGER enabled
        INTEGER rollout_pct
        TEXT config_json
        INTEGER updated_at
    }
    USER_FEATURE_OVERRIDES {
        TEXT user_id PK
        TEXT flag_key PK
        INTEGER enabled
        TEXT variant
        INTEGER updated_at
    }
    EXPERIMENT_EXPOSURES {
        TEXT experiment_id PK
        TEXT user_id PK
        TEXT variant
        TEXT unit_type
        TEXT unit_id
        INTEGER is_override
        INTEGER exposed_at
    }
    EXPERIMENT_EXCLUSIONS {
        TEXT user_id PK
        TEXT added_by
        INTEGER created_at
    }
    USER_PRIVACY_SETTINGS {
        TEXT user_id PK
        TEXT default_visibility
        INTEGER hide_failures
        INTEGER hide_titles
        INTEGER show_in_leaderboards
        INTEGER allow_friend_requests
        INTEGER updated_at
    }
    FRIENDSHIPS {
        TEXT id PK
        TEXT user_a
        TEXT user_b
        TEXT requested_by
        TEXT status
        TEXT blocked_by
        INTEGER created_at
        INTEGER updated_at
    }
    INVITATIONS {
        TEXT id PK
        TEXT code UK
        TEXT inviter_id
        TEXT kind
        TEXT target_id
        INTEGER max_uses
        INTEGER uses_count
        INTEGER expires_at
        INTEGER revoked_at
        INTEGER created_at
    }
    INVITATION_REDEMPTIONS {
        TEXT id PK
        TEXT invitation_id
        TEXT user_id
        INTEGER redeemed_at
    }
    SCHEDULED_JOBS {
        TEXT id PK
        TEXT dedupe_key UK
        TEXT job_type
        TEXT payload_json
        INTEGER run_at
        INTEGER locked_at
        INTEGER attempts
        INTEGER max_attempts
        TEXT last_error
        TEXT status
        INTEGER created_at
        INTEGER updated_at
    }
    PARTIES {
        TEXT id PK
        TEXT name
        TEXT owner_id
        INTEGER max_members
        INTEGER closed_at
        INTEGER created_at
    }
    PARTY_MEMBERS {
        TEXT party_id PK
        TEXT user_id PK
        TEXT role
        INTEGER joined_at
        INTEGER left_at
    }
    GROUP_COMMITMENTS {
        TEXT id PK
        TEXT party_id
        TEXT creator_id
        TEXT title
        TEXT criteria
        TEXT proof_type
        TEXT category
        INTEGER due_at
        TEXT zone
        TEXT success_policy
        TEXT success_mode
        INTEGER min_required
        TEXT initial_member_ids_json
        TEXT status
        INTEGER created_at
        INTEGER activated_at
        INTEGER resolved_at
    }
    GROUP_COMMITMENT_PARTICIPANTS {
        TEXT group_commitment_id PK
        TEXT user_id PK
        TEXT commitment_id
        TEXT status
        INTEGER joined_at
        INTEGER completed_at
        INTEGER left_at
    }
    GROUP_NUDGES {
        TEXT group_commitment_id PK
        TEXT target_user_id PK
        TEXT nudged_by
        TEXT day_key PK
        INTEGER created_at
    }
    ACCOUNTABILITY_PARTNERSHIPS {
        TEXT id PK
        TEXT user_a
        TEXT user_b
        TEXT initiated_by
        TEXT status
        TEXT ended_by
        INTEGER created_at
        INTEGER ended_at
    }
    CHALLENGES {
        TEXT id PK
        TEXT creator_id
        TEXT party_id
        TEXT template_key
        TEXT title
        TEXT description
        TEXT category
        TEXT kind
        INTEGER duration_days
        REAL target_value
        TEXT unit
        INTEGER max_freezes
        TEXT zone
        TEXT start_day_key
        TEXT end_day_key
        TEXT status
        INTEGER created_at
        INTEGER resolved_at
    }
    CHALLENGE_PARTICIPANTS {
        TEXT challenge_id PK
        TEXT user_id PK
        INTEGER completed_days
        REAL total_value
        INTEGER freezes_used
        TEXT status
        INTEGER joined_at
        INTEGER completed_at
    }
    CHALLENGE_CHECKINS {
        TEXT id PK
        TEXT challenge_id
        TEXT user_id
        TEXT day_key
        TEXT kind
        REAL value
        TEXT note
        INTEGER created_at
    }
    USER_STREAKS {
        TEXT user_id PK
        TEXT scope PK
        TEXT scope_id PK
        INTEGER current_count
        INTEGER best_count
        TEXT last_day_key
        TEXT last_zone
        INTEGER last_activity_at
        TEXT freeze_used_week
        INTEGER freeze_count_used
        TEXT celebrated_milestones_json
        INTEGER pending_milestone
        INTEGER updated_at
    }
    REACTIONS {
        TEXT target_type PK
        TEXT target_id PK
        TEXT user_id PK
        TEXT reaction_code
        INTEGER created_at
        INTEGER updated_at
    }
    CONTENT_REPORTS {
        TEXT id PK
        TEXT reporter_id
        TEXT target_type
        TEXT target_id
        TEXT target_owner_id
        TEXT reason
        TEXT comment
        TEXT status
        INTEGER created_at
        INTEGER resolved_at
        TEXT reviewed_by
        TEXT resolution_note
    }
    HIDDEN_CONTENT {
        TEXT target_type PK
        TEXT target_id PK
        INTEGER hidden
        TEXT reason
        TEXT hidden_by
        INTEGER hidden_at
        TEXT restored_by
        INTEGER restored_at
        TEXT restore_reason
    }
    WEEKLY_REPORTS {
        TEXT id PK
        TEXT user_id
        TEXT week_key
        TEXT zone
        TEXT stats_json
        TEXT recommendations_json
        TEXT advice_source
        INTEGER generated_at
        INTEGER opened_at
    }
    USER_NOTIFICATION_PREFS {
        TEXT user_id PK
        INTEGER reminders
        INTEGER reactions
        INTEGER reports
        INTEGER party_activity
        INTEGER updated_at
    }

    SPACES ||--o{ SESSIONS : owns
    SPACES ||--o{ FILES : contains
    FEATURE_FLAGS ||--o{ USER_FEATURE_OVERRIDES : overrides
    FEATURE_FLAGS ||--o{ EXPERIMENT_EXPOSURES : exposes
    INVITATIONS ||--o{ INVITATION_REDEMPTIONS : redeemed_by
    PARTIES ||--o{ PARTY_MEMBERS : has
    PARTIES ||--o{ GROUP_COMMITMENTS : owns
    GROUP_COMMITMENTS ||--o{ GROUP_COMMITMENT_PARTICIPANTS : includes
    GROUP_COMMITMENTS ||--o{ GROUP_NUDGES : nudges
    CHALLENGES ||--o{ CHALLENGE_PARTICIPANTS : includes
    CHALLENGES ||--o{ CHALLENGE_CHECKINS : logs
```

## Базовые таблицы (`server/db.ts`)

| Таблица | Назначение | Индексы |
| --- | --- | --- |
| `spaces` | Зашифрованный JSON-слепок (`live`, `demo:<uid>`) с `modified` | `spaces_modified(modified)` |
| `sessions` | Активные сессии (`hash` = SHA-256 cookie `ant`) | `sessions_expires`, `sessions_space`, `sessions_uid` |
| `receipts` | Кэш идемпотентности для `POST /api/do` (`24ч`) | `receipts_expires`, `receipts_uid` |
| `dedup` | Защита от replay-атак Telegram `initData` и webhook update id | `dedup_expires` |
| `files` | Зашифрованные вложения доказательств (фото WebP / PDF) | `file_hash(space, digest)`, `files_uid`, `files_used_at` |
| `events` | Событийная аналитика (`at`, `name`, `uid`, `props`, ...) | `events_user(uid, at)`, `events_at(at)`, `events_name_at(name, at)` |

## Реестр миграций (`server/migrations.ts`)

Миграции применяются автоматически и идемпотентно при инициализации `server/db.ts` в транзакциях `BEGIN IMMEDIATE` и фиксируются в таблице `schema_migrations`.

1. **Версия `1` — `001_foundation_v2`**
   - Таблицы: `feature_flags`, `user_feature_overrides` (`user_feature_overrides_flag`), `user_privacy_settings`, `friendships` (`CHECK (user_a < user_b)`, `UNIQUE (user_a, user_b)`, `friendships_a`, `friendships_b`), `invitations` (`invitations_inviter`, `invitations_target`, `invitations_expires`), `invitation_redemptions` (`UNIQUE (invitation_id, user_id)`, `invitation_redemptions_user`), `scheduled_jobs` (`dedupe_key UNIQUE`, `scheduled_jobs_due`).
   - Изменения существующих таблиц: `events.props`, `files.storage`, `files.blob_path`, индекс `events_name_at`.
   - Заполнение начальных ключей `feature_flags` с `enabled=0, rollout_pct=0`.

2. **Версия `2` — `002_party_group_partner`**
   - Таблицы: `parties` (`parties_owner`), `party_members` (`party_members_user`), `group_commitments` (`group_commitments_party`), `group_commitment_participants` (`gcp_user`, `gcp_commitment`), `group_nudges` (`PRIMARY KEY (group_commitment_id, target_user_id, day_key)`), `accountability_partnerships` (`CHECK (user_a < user_b)`, частичный уникальный индекс `ap_pair_open ON (user_a, user_b) WHERE status IN ('pending', 'active')`, `ap_user_a`, `ap_user_b`).
   - Сидирование флага `ff_multi_party` (`enabled=0`).

3. **Версия `3` — `003_challenges_streaks_reactions`**
   - Таблицы: `challenges` (`challenges_party`, `challenges_status_end`), `challenge_participants` (`cp_user`), `challenge_checkins` (`UNIQUE (challenge_id, user_id, day_key)`, `cc_challenge_day`), `user_streaks` (`user_streaks_user`), `reactions` (`reactions_target`), `content_reports` (`UNIQUE (reporter_id, target_type, target_id)`, `content_reports_status`).

4. **Версия `4` — `004_weekly_notifications_moderation_ab`**
   - Таблицы: `weekly_reports` (`UNIQUE (user_id, week_key)`, `weekly_reports_user`), `user_notification_prefs`, `hidden_content` (`hidden_content_active`), `experiment_exposures` (`exp_exposures_exp`).
   - Изменения существующих таблиц: `content_reports.reviewed_by`, `content_reports.resolution_note`.

5. **Версия `5` — `005_experiment_exclusions`**
   - Таблица: `experiment_exclusions(user_id TEXT PRIMARY KEY, added_by TEXT, created_at INTEGER NOT NULL)` — список `user_id` команды/QA, исключаемых только из аналитики A/B-экспериментов (без выдачи прав).

## Откат миграций

Функция `rollbackMigration(database, targetVersion)` в `server/migrations.ts` выполняет пошаговый транзакционный откат от версии `5` вниз к `targetVersion`:
- `< 5`: удаляет `experiment_exclusions`, строки `schema_migrations` (`>= 5`).
- `< 4`: удаляет `experiment_exposures`, `hidden_content`, `user_notification_prefs`, `weekly_reports`, строки `schema_migrations` (`>= 4`).
- `< 3`: удаляет `content_reports`, `reactions`, `user_streaks`, `challenge_checkins`, `challenge_participants`, `challenges`, строки `>= 3`.
- `< 2`: удаляет `accountability_partnerships`, `group_nudges`, `group_commitment_participants`, `group_commitments`, `party_members`, `parties`, ключ `ff_multi_party`, строки `>= 2`.
- `< 1`: удаляет `scheduled_jobs`, `invitation_redemptions`, `invitations`, `friendships`, `user_privacy_settings`, `user_feature_overrides`, `feature_flags`, строки `>= 1`.

*(Добавленные через `ALTER TABLE` nullable-столбцы в `events`, `files`, `content_reports` в SQLite сохраняются без потери данных базового MVP.)*
