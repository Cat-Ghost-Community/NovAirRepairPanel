export const MANAGED_STAGES={general:'داشبورد عمومی؛ در انتظار ارجاع',diagnosis:'عیب‌یابی و تهیهٔ برآورد',manager_review:'بررسی مدیر تعمیرات',owner_review:'بررسی مسئول تأیید هزینه',customer_approval:'در انتظار تأیید مشتری',approved_queue:'تأییدشده؛ در انتظار ارجاع تعمیر',repair:'انجام تعمیر',reception:'پذیرش؛ آمادهٔ تحویل'} as const;
export type ManagedStage=keyof typeof MANAGED_STAGES;
export const MANAGED_REPAIR_DDL=`
CREATE TABLE IF NOT EXISTS managed_repair_cases(
 ticket_id INTEGER PRIMARY KEY REFERENCES repair_tickets(id),stage TEXT NOT NULL CHECK(stage IN ('general','diagnosis','manager_review','owner_review','customer_approval','approved_queue','repair','reception')),
 manager_id INTEGER REFERENCES users(id),approver_id INTEGER REFERENCES users(id),estimate_id INTEGER REFERENCES estimates(id),estimate_hash TEXT,
 internal_approved_by INTEGER REFERENCES users(id),internal_approved_at TEXT,version INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL DEFAULT(datetime('now'))
);
CREATE TABLE IF NOT EXISTS managed_repair_events(
 id INTEGER PRIMARY KEY AUTOINCREMENT,ticket_id INTEGER NOT NULL REFERENCES repair_tickets(id),actor_id INTEGER REFERENCES users(id),
 action TEXT NOT NULL,from_stage TEXT,to_stage TEXT NOT NULL,note TEXT,estimate_id INTEGER REFERENCES estimates(id),created_at TEXT NOT NULL DEFAULT(datetime('now')),
 actor_name TEXT,actor_role TEXT,recipient_id INTEGER,recipient_name TEXT,recipient_role TEXT
);
CREATE INDEX IF NOT EXISTS idx_managed_repair_stage ON managed_repair_cases(stage,manager_id,approver_id,ticket_id);
CREATE TRIGGER IF NOT EXISTS managed_events_no_update BEFORE UPDATE ON managed_repair_events BEGIN SELECT RAISE(ABORT,'Handoff history is immutable');END;
CREATE TRIGGER IF NOT EXISTS managed_events_no_delete BEFORE DELETE ON managed_repair_events BEGIN SELECT RAISE(ABORT,'Handoff history is immutable');END;
CREATE TABLE IF NOT EXISTS workspace_preferences(user_id INTEGER PRIMARY KEY REFERENCES users(id),settings TEXT NOT NULL DEFAULT '{}',version INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS workspace_tasks(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),title TEXT NOT NULL,due_date TEXT,priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('normal','urgent')),done INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT(datetime('now')));
CREATE INDEX IF NOT EXISTS idx_workspace_task_owner ON workspace_tasks(user_id,done,due_date,id);
CREATE TABLE IF NOT EXISTS workspace_operations(user_id INTEGER NOT NULL REFERENCES users(id),operation_key TEXT NOT NULL,request_hash TEXT NOT NULL,result_json TEXT NOT NULL,PRIMARY KEY(user_id,operation_key));
`;
