CREATE TABLE IF NOT EXISTS memory (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id  TEXT NOT NULL DEFAULT 'feiyu',
  owner_id      TEXT NOT NULL,
  channel       TEXT NOT NULL,
  channel_id    TEXT NOT NULL DEFAULT '',
  kind          TEXT NOT NULL,
  content       TEXT NOT NULL,
  keywords      TEXT NOT NULL DEFAULT '',
  importance    INTEGER NOT NULL DEFAULT 1,
  emotion       INTEGER NOT NULL DEFAULT 0,
  source_session TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  valid_to      INTEGER,
  superseded_by INTEGER,
  status        TEXT NOT NULL DEFAULT 'active'
, evidence TEXT NOT NULL DEFAULT '', visibility TEXT NOT NULL DEFAULT 'normal', about TEXT, recall_count INTEGER NOT NULL DEFAULT 0, last_recalled_at INTEGER, importance_locked INTEGER NOT NULL DEFAULT 0, importance_auto_recalled INTEGER NOT NULL DEFAULT 0, sort_date TEXT, source_ref TEXT, invalid_kind TEXT, domain TEXT);

CREATE INDEX IF NOT EXISTS idx_memory_owner_active
  ON memory(character_id, owner_id, status, valid_to);

CREATE INDEX IF NOT EXISTS idx_memory_channel_recent
  ON memory(character_id, channel, channel_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS person (
  canonical_id      TEXT PRIMARY KEY,
  qq_uin            TEXT UNIQUE,
  douyin_uid        TEXT UNIQUE,
  display_name      TEXT NOT NULL DEFAULT '未知用户',
  aliases           TEXT NOT NULL DEFAULT '[]',
  relation_stage    TEXT NOT NULL DEFAULT 'stranger',
  interaction_count INTEGER NOT NULL DEFAULT 0,
  first_seen_at     INTEGER NOT NULL,
  last_seen_at      INTEGER NOT NULL
, bili_uid TEXT, affinity REAL, affinity_at INTEGER, prev_seen_at INTEGER, stage_locked INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER);

CREATE TABLE IF NOT EXISTS day (
  date              TEXT NOT NULL,
  character_id      TEXT NOT NULL DEFAULT 'feiyu',
  plan_json         TEXT NOT NULL,
  proactive_count   INTEGER NOT NULL DEFAULT 0,
  last_proactive_at INTEGER,
  generated_at      INTEGER NOT NULL,
  PRIMARY KEY (character_id, date)
);

CREATE TABLE IF NOT EXISTS pending (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id  TEXT NOT NULL DEFAULT 'feiyu',
  owner_id      TEXT NOT NULL,
  channel       TEXT NOT NULL,
  channel_id    TEXT NOT NULL,
  due_at        INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending',
  created_at    INTEGER NOT NULL
, attempts INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'user', surfaced_at INTEGER);

CREATE INDEX IF NOT EXISTS idx_pending_due
  ON pending(character_id, status, due_at ASC);

CREATE TABLE IF NOT EXISTS vec_meta (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  model_id      TEXT NOT NULL,
  dim           INTEGER NOT NULL,
  provider      TEXT NOT NULL DEFAULT 'openai-compatible',
  generation_id INTEGER NOT NULL DEFAULT 1,
  built_at      INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'ready'
);

CREATE TABLE IF NOT EXISTS vec (
  memory_id     INTEGER PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
  model_id      TEXT NOT NULL,
  dim           INTEGER NOT NULL,
  generation_id INTEGER NOT NULL,
  blob          BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_source (
  summary_id INTEGER NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
  PRIMARY KEY (summary_id, source_id), UNIQUE(source_id)
);

CREATE INDEX IF NOT EXISTS idx_weekly_summary ON weekly_source(summary_id);

CREATE TABLE IF NOT EXISTS kv (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_session (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  channel        TEXT NOT NULL,
  channel_id     TEXT NOT NULL,
  session_id     TEXT NOT NULL UNIQUE,
  workspace_path TEXT NOT NULL,
  title          TEXT NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL,
  last_inbound_at INTEGER,
  status         TEXT NOT NULL DEFAULT 'active'
, merged_into TEXT);

CREATE INDEX IF NOT EXISTS idx_chat_session_active
  ON chat_session(channel, channel_id, status);

CREATE TABLE IF NOT EXISTS bili_seen (
  bvid          TEXT PRIMARY KEY,
  aid           TEXT NOT NULL DEFAULT '',
  title         TEXT NOT NULL DEFAULT '',
  owner_name    TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL DEFAULT 'recommend',
  impression    TEXT NOT NULL DEFAULT '',
  skipped       INTEGER NOT NULL DEFAULT 0,
  liked         INTEGER NOT NULL DEFAULT 0,
  memory_id     INTEGER,
  seen_at       INTEGER NOT NULL,
  seen_real_at  INTEGER NOT NULL
, favorited INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS social_post (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  platform        TEXT NOT NULL DEFAULT 'bili',
  post_id         TEXT NOT NULL DEFAULT '',
  content         TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  created_real_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS social_reply (
  platform        TEXT NOT NULL DEFAULT 'bili',
  notify_id       TEXT NOT NULL,
  from_uid        TEXT NOT NULL DEFAULT '',
  from_name       TEXT NOT NULL DEFAULT '',
  subject         TEXT NOT NULL DEFAULT '',
  content         TEXT NOT NULL DEFAULT '',
  reply           TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'replied',
  created_real_at INTEGER NOT NULL,
  PRIMARY KEY (platform, notify_id)
);

CREATE TABLE IF NOT EXISTS douyin_seen (
  aweme_id      TEXT PRIMARY KEY,
  title         TEXT NOT NULL DEFAULT '',
  author        TEXT NOT NULL DEFAULT '',
  impression    TEXT NOT NULL DEFAULT '',
  skipped       INTEGER NOT NULL DEFAULT 0,
  liked         INTEGER NOT NULL DEFAULT 0,
  memory_id     INTEGER,
  seen_at       INTEGER NOT NULL,
  seen_real_at  INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_person_bili ON person(bili_uid);

CREATE UNIQUE INDEX IF NOT EXISTS idx_person_douyin ON person(douyin_uid);

CREATE INDEX IF NOT EXISTS idx_memory_about ON memory(character_id, about, status);

CREATE TRIGGER IF NOT EXISTS person_prev_seen AFTER UPDATE OF last_seen_at ON person
	 WHEN NEW.last_seen_at - OLD.last_seen_at > 3600000
	 BEGIN UPDATE person SET prev_seen_at = OLD.last_seen_at WHERE canonical_id = NEW.canonical_id; END;

CREATE TRIGGER IF NOT EXISTS weekly_source_deleted BEFORE DELETE ON memory
	BEGIN
	 UPDATE memory SET status='outdated', valid_to=OLD.updated_at WHERE id IN (SELECT summary_id FROM weekly_source WHERE source_id=OLD.id) AND status='active';
	 DELETE FROM vec WHERE memory_id IN (SELECT summary_id FROM weekly_source WHERE source_id=OLD.id);
	END;

CREATE TABLE IF NOT EXISTS douyin_inbox (
   id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL, message_id TEXT NOT NULL,
   payload TEXT NOT NULL, status TEXT NOT NULL, error TEXT NOT NULL DEFAULT '',
   created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(channel_id, message_id)
  );

CREATE INDEX IF NOT EXISTS douyin_inbox_status_id ON douyin_inbox(status,id);

CREATE TABLE IF NOT EXISTS douyin_inbox_gap(id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS douyin_inbox_read_intent (cursor_key TEXT PRIMARY KEY, channel_id TEXT NOT NULL, started_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS douyin_post_job (
   id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, role_date TEXT NOT NULL,
   status TEXT NOT NULL, card_path TEXT NOT NULL DEFAULT '', music TEXT NOT NULL DEFAULT '',
   error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  , kind TEXT NOT NULL DEFAULT 'note');

CREATE TABLE IF NOT EXISTS outbox (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id  TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  segs        TEXT NOT NULL,
  text        TEXT NOT NULL DEFAULT '',
  attempts    INTEGER NOT NULL DEFAULT 0,
  next_at     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'queued',
  last_error  TEXT NOT NULL DEFAULT ''
, conv_id TEXT NOT NULL DEFAULT '');

CREATE INDEX IF NOT EXISTS idx_outbox_queued ON outbox(status, channel_id, id);

CREATE TABLE IF NOT EXISTS import_job (
  id          TEXT PRIMARY KEY,
  status      TEXT NOT NULL,
  file_name   TEXT NOT NULL DEFAULT '',
  file_hash   TEXT NOT NULL DEFAULT '',
  format      TEXT NOT NULL DEFAULT '',
  plan        TEXT NOT NULL,
  progress    TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_import_job_updated ON import_job(updated_at);

CREATE INDEX IF NOT EXISTS idx_memory_superseded_by ON memory(superseded_by) WHERE superseded_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS stance (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		character_id TEXT NOT NULL DEFAULT 'feiyu',
		topic TEXT NOT NULL,
		view TEXT NOT NULL,
		reason TEXT NOT NULL DEFAULT '',
		prev_id INTEGER,
		created_at INTEGER NOT NULL,
		status TEXT NOT NULL DEFAULT 'active'
	);

CREATE INDEX IF NOT EXISTS idx_stance_topic ON stance(topic);

CREATE TABLE IF NOT EXISTS behavior_log (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at INTEGER NOT NULL,
		kind TEXT NOT NULL DEFAULT '',
		channel_id TEXT NOT NULL DEFAULT '',
		title TEXT NOT NULL DEFAULT '',
		who TEXT NOT NULL DEFAULT '',
		text TEXT NOT NULL DEFAULT '',
		reason TEXT NOT NULL DEFAULT ''
	);

CREATE INDEX IF NOT EXISTS idx_behavior_log_at ON behavior_log(at);

CREATE TRIGGER IF NOT EXISTS weekly_protect BEFORE UPDATE ON memory
WHEN OLD.kind='weekly' AND (OLD.content IS NOT NEW.content OR OLD.kind IS NOT NEW.kind OR OLD.visibility IS NOT NEW.visibility OR OLD.owner_id IS NOT NEW.owner_id OR OLD.channel IS NOT NEW.channel OR OLD.channel_id IS NOT NEW.channel_id OR OLD.about IS NOT NEW.about OR (OLD.status != 'active' AND NEW.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'derived weekly summary cannot be edited or restored'); END;

CREATE TABLE IF NOT EXISTS reflection (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			character_id TEXT NOT NULL DEFAULT 'feiyu',
			day TEXT NOT NULL,
			corrected TEXT NOT NULL DEFAULT '',
			overturned TEXT NOT NULL DEFAULT '',
			tomorrow TEXT NOT NULL DEFAULT '',
			source TEXT NOT NULL DEFAULT 'auto',
			created_at INTEGER NOT NULL
		);

CREATE INDEX IF NOT EXISTS idx_reflection_day ON reflection(day);

CREATE TABLE IF NOT EXISTS imitation (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			text TEXT NOT NULL UNIQUE,
			source TEXT NOT NULL DEFAULT '',
			tag TEXT NOT NULL DEFAULT '',
			used_count INTEGER NOT NULL DEFAULT 0,
			last_used_at INTEGER,
			created_at INTEGER NOT NULL
		, scene TEXT NOT NULL DEFAULT '', mood TEXT NOT NULL DEFAULT '', quality TEXT NOT NULL DEFAULT 'good');

CREATE INDEX IF NOT EXISTS idx_imitation_used ON imitation(used_count, last_used_at);

CREATE TABLE IF NOT EXISTS drive_goal (
			topic TEXT PRIMARY KEY,
			kind TEXT NOT NULL,
			weight REAL NOT NULL DEFAULT 0.5,
			runs INTEGER NOT NULL DEFAULT 0,
			best REAL NOT NULL DEFAULT 0,
			last_run_at INTEGER,
			note TEXT,
			created_at INTEGER
		);

CREATE TABLE IF NOT EXISTS drive_run (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			topic TEXT NOT NULL,
			kind TEXT NOT NULL,
			planned_min INTEGER NOT NULL,
			expected REAL NOT NULL DEFAULT 1,
			started_at INTEGER NOT NULL,
			ended_at INTEGER,
			score REAL,
			evidence TEXT,
			verdict TEXT,
			mood_delta INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL
		);

CREATE INDEX IF NOT EXISTS idx_drive_run_started ON drive_run(started_at);

CREATE TABLE IF NOT EXISTS drive_habit (
			topic TEXT PRIMARY KEY,
			kind TEXT NOT NULL,
			days INTEGER NOT NULL,
			runs INTEGER NOT NULL,
			avg_score REAL NOT NULL,
			status TEXT NOT NULL DEFAULT 'candidate',
			created_at INTEGER
		);

CREATE TABLE IF NOT EXISTS promise (
			id           INTEGER PRIMARY KEY AUTOINCREMENT,
			character_id TEXT NOT NULL,
			text         TEXT NOT NULL,
			keywords     TEXT NOT NULL,
			channel_id   TEXT NOT NULL DEFAULT '',
			made_at      INTEGER NOT NULL,
			done_at      INTEGER,
			status       TEXT NOT NULL DEFAULT 'open',
			evidence     TEXT NOT NULL DEFAULT '',
			created_at   INTEGER NOT NULL
		);

CREATE INDEX IF NOT EXISTS idx_promise_status ON promise(character_id, status, made_at);

CREATE TABLE IF NOT EXISTS task_job (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			character_id TEXT NOT NULL DEFAULT 'feiyu',
			kind TEXT NOT NULL DEFAULT 'custom',
			want TEXT NOT NULL,
			done_when TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'open',
			attempts INTEGER NOT NULL DEFAULT 0,
			nudges INTEGER NOT NULL DEFAULT 0,
			evidence TEXT NOT NULL DEFAULT '',
			channel_id TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL,
			next_check_at INTEGER NOT NULL
		);

CREATE INDEX IF NOT EXISTS idx_task_job_due ON task_job(status, next_check_at);

CREATE TABLE IF NOT EXISTS drive_like (
			topic TEXT PRIMARY KEY,
			kind TEXT NOT NULL,
			likes INTEGER NOT NULL DEFAULT 0,
			misses INTEGER NOT NULL DEFAULT 0,
			last_at INTEGER
		);

CREATE TABLE IF NOT EXISTS drive_skill (
			topic TEXT PRIMARY KEY,
			kind TEXT NOT NULL,
			successes INTEGER NOT NULL DEFAULT 0,
			attempts INTEGER NOT NULL DEFAULT 0,
			best REAL NOT NULL DEFAULT 0,
			last_at INTEGER
		);

CREATE TABLE IF NOT EXISTS own_message (
  channel_id    TEXT NOT NULL,
  message_id    TEXT NOT NULL,
  text          TEXT NOT NULL DEFAULT '',
  at            INTEGER NOT NULL,
  PRIMARY KEY (channel_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_own_message_at ON own_message(at);

CREATE TABLE IF NOT EXISTS handoff (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			text TEXT NOT NULL,
			kind TEXT NOT NULL DEFAULT 'change',
			from_who TEXT NOT NULL DEFAULT 'lead',
			at INTEGER NOT NULL,
			seen_at INTEGER,
			memory_id INTEGER
		);

CREATE INDEX IF NOT EXISTS idx_handoff_seen ON handoff(seen_at);

CREATE TABLE IF NOT EXISTS lead_request (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at INTEGER NOT NULL,
		channel_id TEXT,
		title TEXT NOT NULL,
		detail TEXT,
		want TEXT,
		why TEXT,
		status TEXT NOT NULL DEFAULT 'open',
		done_at INTEGER,
		reply TEXT,
		file TEXT
	);

CREATE INDEX IF NOT EXISTS idx_lead_status ON lead_request (status, at);

CREATE TABLE IF NOT EXISTS my_tool (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL UNIQUE,
		what TEXT NOT NULL DEFAULT '',
		file TEXT NOT NULL DEFAULT '',
		created_at INTEGER NOT NULL,
		runs INTEGER NOT NULL DEFAULT 0,
		ok_runs INTEGER NOT NULL DEFAULT 0,
		last_run_at INTEGER,
		last_status TEXT
	);

CREATE INDEX IF NOT EXISTS idx_my_tool_runs ON my_tool(runs);

CREATE TABLE IF NOT EXISTS selfcheck_probe (k TEXT PRIMARY KEY, v TEXT, at INTEGER);

CREATE INDEX IF NOT EXISTS idx_memory_domain ON memory(domain, created_at);

CREATE TABLE IF NOT EXISTS mind_turn (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at INTEGER NOT NULL,
		channel_id TEXT,
		need TEXT NOT NULL DEFAULT '',
		situation TEXT NOT NULL DEFAULT '',
		judgment TEXT NOT NULL DEFAULT '',
		feeling TEXT NOT NULL DEFAULT '',
		choice TEXT NOT NULL DEFAULT '',
		outcome TEXT NOT NULL DEFAULT '',
		created_at INTEGER NOT NULL
	);

CREATE INDEX IF NOT EXISTS idx_mind_at ON mind_turn(at);

CREATE TABLE IF NOT EXISTS self_state (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER);

CREATE TABLE IF NOT EXISTS self_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, title TEXT, detail TEXT);

CREATE INDEX IF NOT EXISTS idx_self_events_at ON self_events(at);

CREATE TABLE IF NOT EXISTS person_regard (
			person_id TEXT PRIMARY KEY,
			weight REAL NOT NULL DEFAULT 0.5,
			touches INTEGER NOT NULL DEFAULT 0,
			up_count INTEGER NOT NULL DEFAULT 0,
			down_count INTEGER NOT NULL DEFAULT 0,
			last_signal TEXT,
			why TEXT,
			updated_at INTEGER
		);

CREATE TABLE IF NOT EXISTS topic_regard (
			topic TEXT PRIMARY KEY,
			kind TEXT,
			weight REAL NOT NULL DEFAULT 0.5,
			touches INTEGER NOT NULL DEFAULT 0,
			up_count INTEGER NOT NULL DEFAULT 0,
			down_count INTEGER NOT NULL DEFAULT 0,
			last_signal TEXT,
			why TEXT,
			updated_at INTEGER
		);

CREATE TABLE IF NOT EXISTS story (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			character_id TEXT NOT NULL,
			day_from TEXT NOT NULL,
			day_to TEXT NOT NULL,
			title TEXT NOT NULL,
			body TEXT NOT NULL,
			ids TEXT NOT NULL DEFAULT '',
			tags TEXT NOT NULL DEFAULT '',
			source TEXT NOT NULL DEFAULT 'build',
			created_at INTEGER NOT NULL
		);

CREATE INDEX IF NOT EXISTS idx_story_range ON story(character_id, day_from, day_to);

CREATE TABLE IF NOT EXISTS mood_event (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				character_id TEXT NOT NULL DEFAULT 'feiyu',
				at INTEGER NOT NULL,
				src TEXT NOT NULL DEFAULT '',
				kind TEXT NOT NULL DEFAULT '',
				feel TEXT NOT NULL DEFAULT '',
				axis TEXT NOT NULL DEFAULT '',
				delta REAL NOT NULL DEFAULT 0,
				intensity REAL NOT NULL DEFAULT 1,
				outlet TEXT NOT NULL DEFAULT '',
				memory_id INTEGER,
				detail TEXT NOT NULL DEFAULT '',
				why TEXT NOT NULL DEFAULT ''
			);

CREATE INDEX IF NOT EXISTS idx_mood_event_at ON mood_event (at);

CREATE TABLE IF NOT EXISTS desire (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at INTEGER NOT NULL,
		payload TEXT NOT NULL
	);

CREATE INDEX IF NOT EXISTS idx_desire_at ON desire (at);

CREATE TABLE IF NOT EXISTS arbiter (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at INTEGER NOT NULL,
		chosen TEXT NOT NULL,
		score REAL NOT NULL,
		ranking TEXT NOT NULL,
		reason TEXT
	);

CREATE INDEX IF NOT EXISTS idx_arbiter_at ON arbiter (at);

CREATE TABLE IF NOT EXISTS decision_log (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			at INTEGER NOT NULL,
			topic TEXT NOT NULL DEFAULT '',
			choice TEXT NOT NULL DEFAULT '',
			why TEXT NOT NULL DEFAULT '',
			worst TEXT NOT NULL DEFAULT '',
			revert_days INTEGER NOT NULL DEFAULT 7,
			source TEXT NOT NULL DEFAULT 'self',
			reviewed_at INTEGER,
			outcome TEXT NOT NULL DEFAULT '',
			outcome_ok INTEGER,
			created_at INTEGER NOT NULL
		);

CREATE INDEX IF NOT EXISTS idx_decision_at ON decision_log(at);

CREATE TABLE IF NOT EXISTS scheduled_task (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT NOT NULL,
  prompt            TEXT NOT NULL,
  enabled           INTEGER NOT NULL DEFAULT 1,
  recurrence        TEXT NOT NULL DEFAULT 'once',
  next_run_at       INTEGER,
  interval_minutes  INTEGER,
  daily_hhmm        TEXT,
  target_channel_id TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'active',
  attempts          INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT NOT NULL DEFAULT '',
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_task_due
  ON scheduled_task(enabled, status, next_run_at);

CREATE TABLE IF NOT EXISTS humanline (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      who TEXT, platform TEXT, channel_id TEXT, text TEXT, hash TEXT UNIQUE, at INTEGER
    );

CREATE INDEX IF NOT EXISTS humanline_at ON humanline(at);

CREATE INDEX IF NOT EXISTS humanline_who ON humanline(who);

CREATE TABLE IF NOT EXISTS owed (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'do',
    status TEXT NOT NULL DEFAULT 'open',
    attempts INTEGER NOT NULL DEFAULT 0,
    evidence TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

CREATE INDEX IF NOT EXISTS owed_status ON owed(status, created_at);

CREATE TABLE IF NOT EXISTS self_regard (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    text TEXT,
    delta REAL NOT NULL
  );

CREATE INDEX IF NOT EXISTS self_regard_at ON self_regard(at);

CREATE TABLE IF NOT EXISTS _conc_probe (k TEXT PRIMARY KEY, n INTEGER);

CREATE TRIGGER IF NOT EXISTS weekly_source_changed AFTER UPDATE OF content,status,valid_to,visibility,channel,channel_id,kind,about ON memory
	WHEN OLD.content IS NOT NEW.content OR OLD.status IS NOT NEW.status OR OLD.valid_to IS NOT NEW.valid_to OR OLD.visibility IS NOT NEW.visibility OR OLD.channel IS NOT NEW.channel OR OLD.channel_id IS NOT NEW.channel_id OR OLD.kind IS NOT NEW.kind OR OLD.about IS NOT NEW.about
	BEGIN
	 UPDATE memory SET status='outdated', valid_to=NEW.updated_at, updated_at=NEW.updated_at WHERE id IN (SELECT summary_id FROM weekly_source WHERE source_id=OLD.id) AND status='active';
	 DELETE FROM vec WHERE memory_id IN (SELECT summary_id FROM weekly_source WHERE source_id=OLD.id);
	END;
