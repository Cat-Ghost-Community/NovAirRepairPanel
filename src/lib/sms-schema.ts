export const SMS_DDL=`CREATE TABLE IF NOT EXISTS sms_event_rules(event TEXT PRIMARY KEY,template_id INTEGER REFERENCES message_templates(id),enabled INTEGER NOT NULL DEFAULT 1,version INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_sms_pending ON messages(channel,direction,status,id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sms_event_once ON messages(event_identity) WHERE event_identity IS NOT NULL;`;
export const SMS_COLUMNS:Array<[string,string,string]>=Object.entries({
 message_templates:{mode:"TEXT NOT NULL DEFAULT 'text'",provider_template_id:'INTEGER',parameters_json:"TEXT NOT NULL DEFAULT '[]'",version:'INTEGER NOT NULL DEFAULT 0'},
 messages:{recipient:'TEXT',provider:'TEXT',provider_message_id:'TEXT',provider_pack_id:'TEXT',payload_json:'TEXT',template_id:'INTEGER',event_key:'TEXT',event_identity:'TEXT',attempts:'INTEGER NOT NULL DEFAULT 0',processing_at:'INTEGER',last_error:'TEXT',delivery_state:'INTEGER',delivery_checked_at:'INTEGER'},
 purchase_orders:{requester_name:'TEXT',creator_name:'TEXT',creator_username:'TEXT',urgency:"TEXT NOT NULL DEFAULT 'normal'",requirements:'TEXT'},
}).flatMap(([table,columns])=>Object.entries(columns).map(([column,type]):[string,string,string]=>[table,column,`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`]));
