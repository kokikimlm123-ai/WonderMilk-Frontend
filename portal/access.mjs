import {DatabaseSync} from 'node:sqlite';
// All membership and grant objects must come from trusted server-side storage.
export function allowed(session, membership, grant, action, now = Date.now()) {
  return Boolean(session?.userId && Number.isFinite(session.expiresAt) && session.expiresAt > now &&
    membership?.userId === session.userId && membership.status === 'active' &&
    typeof membership.organizationId === 'string' && membership.organizationId.length > 0 &&
    grant?.organizationId === membership.organizationId && grant.status === 'approved' &&
    grant.revokedAt == null && (grant.expiresAt == null || (Number.isFinite(grant.expiresAt) && grant.expiresAt > now)) &&
    ['view','download'].includes(action) && Array.isArray(grant.actions) && grant.actions.includes(action));
}
// Opens an existing SQLite snapshot read-only. Never instantiate the LINE Store:
// its constructor mutates queues and creates tables.
export class AgentReader {
  constructor(path) { this.db = new DatabaseSync(path, {readOnly: true}); }
  close() { this.db.close(); }
  read(session, membership, grant) {
    if (!allowed(session,membership,grant,'view') || grant.source !== 'agent-v1') return null;
    const row = this.db.prepare('SELECT id,value,version FROM records WHERE id=?').get(grant.sourceId);
    if (!row || row.version !== grant.sourceVersion) return null;
    const record = JSON.parse(row.value);
    if (record.farm !== grant.farm) return null;
    // Explicit field approval prevents exposing LINE IDs, notes or internal metadata.
    const data = {};
    for (const key of grant.fields || []) {
      if (typeof key === 'string' && Object.hasOwn(record.data || {},key))
        Object.defineProperty(data,key,{value:record.data[key],enumerable:true});
    }
    return {id:row.id,version:row.version,farm:record.farm,type:record.type,date:record.date,cow_id:record.cow_id,data};
  }
}
