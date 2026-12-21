import type { DatabaseSync } from 'node:sqlite'

const DEFAULT_FLAG_KEYS = [
  'ff_normalized_store',
  'ff_privacy_v2',
  'ff_friends',
  'ff_invitations_v2',
  'ff_self_verify',
  'ff_party_v2',
  'ff_accountability_partner',
  'ff_challenges',
  'ff_streaks_v2',
  'ff_reactions',
  'ff_weekly_report',
  'ff_weekly_report_llm',
  'ff_notifications_v2',
  'ff_scheduler_v2',
  'ff_analytics_v2',
  'ff_blob_fs_storage',
  'ff_multi_party',
  'exp_social_onboarding',
] as const

function hasColumn(database: DatabaseSync, table: string, column: string) {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  return cols.some((c) => c.name === column)
}

export function runMigrations(database: DatabaseSync) {
  database.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)',
  )
  const applied = new Set(
    (database.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) =>
      Number(r.version),
    ),
  )
  if (!applied.has(1)) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS feature_flags (
          key TEXT PRIMARY KEY,
          enabled INTEGER NOT NULL DEFAULT 0,
          rollout_pct INTEGER NOT NULL DEFAULT 0,
          config_json TEXT,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_feature_overrides (
          user_id TEXT NOT NULL,
          flag_key TEXT NOT NULL,
          enabled INTEGER NOT NULL,
          variant TEXT,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, flag_key)
        );
        CREATE INDEX IF NOT EXISTS user_feature_overrides_flag ON user_feature_overrides(flag_key);
        CREATE TABLE IF NOT EXISTS user_privacy_settings (
          user_id TEXT PRIMARY KEY,
          default_visibility TEXT NOT NULL DEFAULT 'private',
          hide_failures INTEGER NOT NULL DEFAULT 0,
          hide_titles INTEGER NOT NULL DEFAULT 0,
          show_in_leaderboards INTEGER NOT NULL DEFAULT 1,
          allow_friend_requests INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS friendships (
          id TEXT PRIMARY KEY,
          user_a TEXT NOT NULL,
          user_b TEXT NOT NULL,
          requested_by TEXT NOT NULL,
          status TEXT NOT NULL,
          blocked_by TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          CHECK (user_a < user_b),
          UNIQUE (user_a, user_b)
        );
        CREATE INDEX IF NOT EXISTS friendships_a ON friendships(user_a, status);
        CREATE INDEX IF NOT EXISTS friendships_b ON friendships(user_b, status);
        CREATE TABLE IF NOT EXISTS invitations (
          id TEXT PRIMARY KEY,
          code TEXT UNIQUE NOT NULL,
          inviter_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          target_id TEXT,
          max_uses INTEGER NOT NULL DEFAULT 1,
          uses_count INTEGER NOT NULL DEFAULT 0,
          expires_at INTEGER NOT NULL,
          revoked_at INTEGER,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS invitations_inviter ON invitations(inviter_id, created_at);
        CREATE INDEX IF NOT EXISTS invitations_target ON invitations(kind, target_id);
        CREATE INDEX IF NOT EXISTS invitations_expires ON invitations(expires_at);
        CREATE TABLE IF NOT EXISTS invitation_redemptions (
          id TEXT PRIMARY KEY,
          invitation_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          redeemed_at INTEGER NOT NULL,
          UNIQUE (invitation_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS invitation_redemptions_user ON invitation_redemptions(user_id);
        CREATE TABLE IF NOT EXISTS scheduled_jobs (
          id TEXT PRIMARY KEY,
          dedupe_key TEXT UNIQUE NOT NULL,
          job_type TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          run_at INTEGER NOT NULL,
          locked_at INTEGER,
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 5,
          last_error TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS scheduled_jobs_due ON scheduled_jobs(status, run_at);
      `)
      if (!hasColumn(database, 'events', 'props')) {
        database.exec('ALTER TABLE events ADD COLUMN props TEXT')
      }
      database.exec('CREATE INDEX IF NOT EXISTS events_name_at ON events(name, at)')
      if (!hasColumn(database, 'files', 'storage')) {
        database.exec("ALTER TABLE files ADD COLUMN storage TEXT NOT NULL DEFAULT 'db'")
      }
      if (!hasColumn(database, 'files', 'blob_path')) {
        database.exec('ALTER TABLE files ADD COLUMN blob_path TEXT')
      }
      const now = Date.now()
      const seedStmt = database.prepare(
        'INSERT OR IGNORE INTO feature_flags(key, enabled, rollout_pct, config_json, updated_at) VALUES(?, 0, 0, NULL, ?)',
      )
      for (const flagKey of DEFAULT_FLAG_KEYS) seedStmt.run(flagKey, now)
      database
        .prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES(?, ?, ?)')
        .run(1, '001_foundation_v2', now)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (!applied.has(2)) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS parties (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          owner_id TEXT NOT NULL,
          max_members INTEGER NOT NULL DEFAULT 8,
          closed_at INTEGER,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS parties_owner ON parties(owner_id);
        CREATE TABLE IF NOT EXISTS party_members (
          party_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          role TEXT NOT NULL,
          joined_at INTEGER NOT NULL,
          left_at INTEGER,
          PRIMARY KEY (party_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS party_members_user ON party_members(user_id, left_at);
        CREATE TABLE IF NOT EXISTS group_commitments (
          id TEXT PRIMARY KEY,
          party_id TEXT NOT NULL,
          creator_id TEXT NOT NULL,
          title TEXT NOT NULL,
          criteria TEXT NOT NULL,
          proof_type TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'Личное',
          due_at INTEGER NOT NULL,
          zone TEXT NOT NULL,
          success_policy TEXT NOT NULL,
          success_mode TEXT NOT NULL,
          min_required INTEGER,
          initial_member_ids_json TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          activated_at INTEGER,
          resolved_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS group_commitments_party ON group_commitments(party_id, status, due_at);
        CREATE TABLE IF NOT EXISTS group_commitment_participants (
          group_commitment_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          commitment_id TEXT,
          status TEXT NOT NULL,
          joined_at INTEGER NOT NULL,
          completed_at INTEGER,
          left_at INTEGER,
          PRIMARY KEY (group_commitment_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS gcp_user ON group_commitment_participants(user_id, status);
        CREATE INDEX IF NOT EXISTS gcp_commitment ON group_commitment_participants(commitment_id);
        CREATE TABLE IF NOT EXISTS group_nudges (
          group_commitment_id TEXT NOT NULL,
          target_user_id TEXT NOT NULL,
          nudged_by TEXT NOT NULL,
          day_key TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (group_commitment_id, target_user_id, day_key)
        );
        CREATE TABLE IF NOT EXISTS accountability_partnerships (
          id TEXT PRIMARY KEY,
          user_a TEXT NOT NULL,
          user_b TEXT NOT NULL,
          initiated_by TEXT NOT NULL,
          status TEXT NOT NULL,
          ended_by TEXT,
          created_at INTEGER NOT NULL,
          ended_at INTEGER,
          CHECK (user_a < user_b)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS ap_pair_open
          ON accountability_partnerships(user_a, user_b)
          WHERE status IN ('pending', 'active');
        CREATE INDEX IF NOT EXISTS ap_user_a ON accountability_partnerships(user_a, status);
        CREATE INDEX IF NOT EXISTS ap_user_b ON accountability_partnerships(user_b, status);
      `)
      const now = Date.now()
      database
        .prepare(
          'INSERT OR IGNORE INTO feature_flags(key, enabled, rollout_pct, config_json, updated_at) VALUES(?, 0, 0, NULL, ?)',
        )
        .run('ff_multi_party', now)
      database
        .prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES(?, ?, ?)')
        .run(2, '002_party_group_partner', now)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (!applied.has(3)) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS challenges (
          id TEXT PRIMARY KEY,
          creator_id TEXT NOT NULL,
          party_id TEXT,
          template_key TEXT,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT 'Личное',
          kind TEXT NOT NULL,
          duration_days INTEGER NOT NULL,
          target_value REAL,
          unit TEXT,
          max_freezes INTEGER NOT NULL DEFAULT 1,
          zone TEXT NOT NULL,
          start_day_key TEXT NOT NULL,
          end_day_key TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          created_at INTEGER NOT NULL,
          resolved_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS challenges_party ON challenges(party_id, status);
        CREATE INDEX IF NOT EXISTS challenges_status_end ON challenges(status, end_day_key);
        CREATE TABLE IF NOT EXISTS challenge_participants (
          challenge_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          completed_days INTEGER NOT NULL DEFAULT 0,
          total_value REAL NOT NULL DEFAULT 0,
          freezes_used INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'active',
          joined_at INTEGER NOT NULL,
          completed_at INTEGER,
          PRIMARY KEY (challenge_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS cp_user ON challenge_participants(user_id, status);
        CREATE TABLE IF NOT EXISTS challenge_checkins (
          id TEXT PRIMARY KEY,
          challenge_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          day_key TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'checkin',
          value REAL NOT NULL DEFAULT 1,
          note TEXT,
          created_at INTEGER NOT NULL,
          UNIQUE (challenge_id, user_id, day_key)
        );
        CREATE INDEX IF NOT EXISTS cc_challenge_day ON challenge_checkins(challenge_id, day_key);
        CREATE TABLE IF NOT EXISTS user_streaks (
          user_id TEXT NOT NULL,
          scope TEXT NOT NULL,
          scope_id TEXT NOT NULL,
          current_count INTEGER NOT NULL DEFAULT 0,
          best_count INTEGER NOT NULL DEFAULT 0,
          last_day_key TEXT,
          last_zone TEXT,
          last_activity_at INTEGER,
          freeze_used_week TEXT,
          freeze_count_used INTEGER NOT NULL DEFAULT 0,
          celebrated_milestones_json TEXT NOT NULL DEFAULT '[]',
          pending_milestone INTEGER,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, scope, scope_id)
        );
        CREATE INDEX IF NOT EXISTS user_streaks_user ON user_streaks(user_id, scope);
        CREATE TABLE IF NOT EXISTS reactions (
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          reaction_code TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (target_type, target_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS reactions_target ON reactions(target_type, target_id);
        CREATE TABLE IF NOT EXISTS content_reports (
          id TEXT PRIMARY KEY,
          reporter_id TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          target_owner_id TEXT NOT NULL,
          reason TEXT NOT NULL,
          comment TEXT,
          status TEXT NOT NULL DEFAULT 'open',
          created_at INTEGER NOT NULL,
          resolved_at INTEGER,
          UNIQUE (reporter_id, target_type, target_id)
        );
        CREATE INDEX IF NOT EXISTS content_reports_status ON content_reports(status, created_at);
      `)
      const now = Date.now()
      database
        .prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES(?, ?, ?)')
        .run(3, '003_challenges_streaks_reactions', now)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (!applied.has(4)) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS weekly_reports (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          week_key TEXT NOT NULL,
          zone TEXT NOT NULL,
          stats_json TEXT NOT NULL,
          recommendations_json TEXT NOT NULL,
          advice_source TEXT NOT NULL DEFAULT 'rule_based',
          generated_at INTEGER NOT NULL,
          opened_at INTEGER,
          UNIQUE (user_id, week_key)
        );
        CREATE INDEX IF NOT EXISTS weekly_reports_user ON weekly_reports(user_id, generated_at);
        CREATE TABLE IF NOT EXISTS user_notification_prefs (
          user_id TEXT PRIMARY KEY,
          reminders INTEGER NOT NULL DEFAULT 1,
          reactions INTEGER NOT NULL DEFAULT 1,
          reports INTEGER NOT NULL DEFAULT 1,
          party_activity INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS hidden_content (
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          hidden INTEGER NOT NULL DEFAULT 1,
          reason TEXT NOT NULL,
          hidden_by TEXT NOT NULL,
          hidden_at INTEGER NOT NULL,
          restored_by TEXT,
          restored_at INTEGER,
          restore_reason TEXT,
          PRIMARY KEY (target_type, target_id)
        );
        CREATE INDEX IF NOT EXISTS hidden_content_active ON hidden_content(hidden, hidden_at);
        CREATE TABLE IF NOT EXISTS experiment_exposures (
          experiment_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          variant TEXT NOT NULL,
          unit_type TEXT NOT NULL DEFAULT 'user',
          unit_id TEXT NOT NULL,
          is_override INTEGER NOT NULL DEFAULT 0,
          exposed_at INTEGER NOT NULL,
          PRIMARY KEY (experiment_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS exp_exposures_exp ON experiment_exposures(experiment_id, variant, is_override);
      `)
      const reportCols = new Set(
        (database.prepare('PRAGMA table_info(content_reports)').all() as { name: string }[]).map(
          (r) => r.name,
        ),
      )
      if (!reportCols.has('reviewed_by')) {
        database.exec('ALTER TABLE content_reports ADD COLUMN reviewed_by TEXT')
      }
      if (!reportCols.has('resolution_note')) {
        database.exec('ALTER TABLE content_reports ADD COLUMN resolution_note TEXT')
      }
      const now = Date.now()
      database
        .prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES(?, ?, ?)')
        .run(4, '004_weekly_notifications_moderation_ab', now)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (!applied.has(5)) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS experiment_exclusions (
          user_id TEXT PRIMARY KEY,
          added_by TEXT,
          created_at INTEGER NOT NULL
        );
      `)
      const now = Date.now()
      database
        .prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES(?, ?, ?)')
        .run(5, '005_experiment_exclusions', now)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (!applied.has(6)) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS goal_pledges (
          id TEXT PRIMARY KEY, goal_id TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL,
          amount_kzt INTEGER NOT NULL CHECK (amount_kzt BETWEEN 100 AND 20000),
          currency TEXT NOT NULL DEFAULT 'KZT' CHECK (currency='KZT'),
          provider TEXT NOT NULL DEFAULT 'p2p' CHECK (provider='p2p'),
          beneficiary_kind TEXT NOT NULL CHECK (beneficiary_kind IN ('friend','party','charity')),
          recipient_user_id TEXT, charity_key TEXT,
          status TEXT NOT NULL CHECK (status IN ('committed','awaiting_appeal','due','receipt_submitted','settled','released','cancelled')),
          receipt_file_id TEXT UNIQUE, receipt_digest TEXT UNIQUE, receipt_at INTEGER, confirmed_by TEXT, settled_at INTEGER,
          version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          CHECK ((beneficiary_kind='charity' AND charity_key IS NOT NULL AND recipient_user_id IS NULL)
            OR (beneficiary_kind IN ('friend','party') AND recipient_user_id IS NOT NULL AND charity_key IS NULL)),
          CHECK (recipient_user_id IS NULL OR recipient_user_id<>owner_id)
        );
        CREATE INDEX IF NOT EXISTS goal_pledges_owner ON goal_pledges(owner_id,status);
        CREATE INDEX IF NOT EXISTS goal_pledges_recipient ON goal_pledges(recipient_user_id,status);
        CREATE TABLE IF NOT EXISTS pledge_ledger (
          id TEXT PRIMARY KEY, pledge_id TEXT NOT NULL, goal_id TEXT NOT NULL,
          actor_id TEXT NOT NULL, event_type TEXT NOT NULL, amount_kzt INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS pledge_ledger_pledge ON pledge_ledger(pledge_id,created_at);
      `)
      const now = Date.now()
      // Managed OFF even when a deployment uses ANT_FLAGS=all. Must be explicitly enabled.
      database.prepare('INSERT OR IGNORE INTO feature_flags(key,enabled,rollout_pct,config_json,updated_at) VALUES(?,0,0,?,?)')
        .run('ff_pledge_p2p', JSON.stringify({ managed: true }), now)
      database.prepare('INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)')
        .run(6, '006_pledge_p2p', now)
      database.exec('COMMIT')
    } catch (e) {
      try { database.exec('ROLLBACK') } catch {}
      throw e
    }
  }

  // Enable the new default once, including on volumes upgraded from the pilot.
  // Later admin changes remain effective on restart.
  if (!applied.has(7)) {
    database.exec('BEGIN IMMEDIATE')
    try {
      const now = Date.now()
      database.prepare("UPDATE feature_flags SET enabled=1, rollout_pct=100, config_json=?, updated_at=? WHERE key IN ('ff_pledge_p2p','ff_friends','ff_invitations_v2')")
        .run(JSON.stringify({managed:true}), now)
      database.prepare('INSERT INTO schema_migrations(version,name,applied_at) VALUES(7,?,?)')
        .run('007_friend_first', now)
      database.exec('COMMIT')
    } catch (e) {
      database.exec('ROLLBACK')
      throw e
    }
  }
}

export function rollbackMigration(database: DatabaseSync, targetVersion: number) {
  if (targetVersion === 6 && database.prepare('SELECT 1 FROM schema_migrations WHERE version=7').get()) {
    database.exec("UPDATE feature_flags SET enabled=0,rollout_pct=0 WHERE key='ff_pledge_p2p'; DELETE FROM schema_migrations WHERE version=7;")
  }
  if (targetVersion < 6 && hasColumn(database, 'goal_pledges', 'id')) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        DROP TABLE IF EXISTS pledge_ledger;
        DROP TABLE IF EXISTS goal_pledges;
        DELETE FROM user_feature_overrides WHERE flag_key='ff_pledge_p2p';
        DELETE FROM experiment_exposures WHERE experiment_id='ff_pledge_p2p';
        DELETE FROM feature_flags WHERE key='ff_pledge_p2p';
        DELETE FROM schema_migrations WHERE version >= 6;
      `)
      database.exec('COMMIT')
    } catch (e) {
      try { database.exec('ROLLBACK') } catch {}
      throw e
    }
  }
  if (targetVersion < 5) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        DROP TABLE IF EXISTS experiment_exclusions;
        DELETE FROM schema_migrations WHERE version >= 5;
      `)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (targetVersion < 4) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        DROP TABLE IF EXISTS experiment_exposures;
        DROP TABLE IF EXISTS hidden_content;
        DROP TABLE IF EXISTS user_notification_prefs;
        DROP TABLE IF EXISTS weekly_reports;
        DELETE FROM schema_migrations WHERE version >= 4;
      `)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (targetVersion < 3) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        DROP TABLE IF EXISTS content_reports;
        DROP TABLE IF EXISTS reactions;
        DROP TABLE IF EXISTS user_streaks;
        DROP TABLE IF EXISTS challenge_checkins;
        DROP TABLE IF EXISTS challenge_participants;
        DROP TABLE IF EXISTS challenges;
        DELETE FROM schema_migrations WHERE version >= 3;
      `)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (targetVersion < 2) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        DROP TABLE IF EXISTS accountability_partnerships;
        DROP TABLE IF EXISTS group_nudges;
        DROP TABLE IF EXISTS group_commitment_participants;
        DROP TABLE IF EXISTS group_commitments;
        DROP TABLE IF EXISTS party_members;
        DROP TABLE IF EXISTS parties;
        DELETE FROM feature_flags WHERE key = 'ff_multi_party';
        DELETE FROM schema_migrations WHERE version >= 2;
      `)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
  if (targetVersion < 1) {
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(`
        DROP TABLE IF EXISTS scheduled_jobs;
        DROP TABLE IF EXISTS invitation_redemptions;
        DROP TABLE IF EXISTS invitations;
        DROP TABLE IF EXISTS friendships;
        DROP TABLE IF EXISTS user_privacy_settings;
        DROP TABLE IF EXISTS user_feature_overrides;
        DROP TABLE IF EXISTS feature_flags;
        DELETE FROM schema_migrations WHERE version >= 1;
      `)
      database.exec('COMMIT')
    } catch (e) {
      try {
        database.exec('ROLLBACK')
      } catch {}
      throw e
    }
  }
}
