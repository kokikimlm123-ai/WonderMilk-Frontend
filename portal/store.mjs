import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {allowed} from './access.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const valid=s=>typeof s==='string' && s.length>0 && s.length<=200;
export class PortalStore {
 constructor(path){
  this.db=new DatabaseSync(path);
  this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('customer','admin')), active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE IF NOT EXISTS memberships(user_id TEXT NOT NULL REFERENCES users(id), org_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','suspended')), PRIMARY KEY(user_id,org_id));
   CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL,mfa INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY,org_id TEXT NOT NULL,value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,org_id TEXT NOT NULL,actor TEXT NOT NULL REFERENCES users(id),subject TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT NOT NULL,action TEXT NOT NULL,object_id TEXT NOT NULL,at INTEGER NOT NULL);
   CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'append-only audit'); END;
   CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'append-only audit'); END;`);
 }
 close(){this.db.close()}
 transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const result=fn();this.db.exec('COMMIT');return result}catch(e){this.db.exec('ROLLBACK');throw e}}
 audit(actor,action,id){this.db.prepare('INSERT INTO audit(actor,action,object_id,at) VALUES(?,?,?,?)').run(actor,action,id,Date.now())}
 // Provision users only through a trusted identity callback or explicit operator setup.
 // These methods are intentionally not exposed as HTTP endpoints.
 provisionUser(id,role='customer'){if(!valid(id)||!['customer','admin'].includes(role))throw Error('INVALID_USER');this.db.prepare('INSERT INTO users(id,role) VALUES(?,?)').run(id,role)}
 issueSession(userId,{mfa=false,ttl=3600000}={}){
  if(!Number.isSafeInteger(ttl)||ttl<1||ttl>86400000||!this.db.prepare('SELECT 1 FROM users WHERE id=? AND active=1').get(userId))throw Error('INVALID_SESSION');
  const token=randomBytes(32).toString('base64url');this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(hash(token),userId,Date.now()+ttl,mfa===true?1:0);return token;
 }
 session(token){if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;const r=this.db.prepare('SELECT s.user_id,s.expires,s.mfa,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>? AND u.active=1').get(hash(token),Date.now());return r?{userId:r.user_id,expiresAt:r.expires,mfa:r.mfa===1,role:r.role}:null}
 logout(token){if(typeof token==='string')this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token))}
 admin(token){const s=this.session(token);if(!s||s.role!=='admin'||!s.mfa)throw Error('FORBIDDEN');return s}
 membership(session,org){if(!session||!valid(org))return null;const r=this.db.prepare('SELECT status FROM memberships WHERE user_id=? AND org_id=?').get(session.userId,org);return r?{userId:session.userId,organizationId:org,status:r.status}:null}
 setMembership(token,user,org,status){const s=this.admin(token);if(!valid(user)||!valid(org)||!['active','suspended'].includes(status))throw Error('INVALID_MEMBERSHIP');this.transaction(()=>{this.db.prepare('INSERT INTO memberships VALUES(?,?,?) ON CONFLICT(user_id,org_id) DO UPDATE SET status=excluded.status').run(user,org,status);this.audit(s.userId,'membership.'+status,user+':'+org)})}
 approve(token,input){const s=this.admin(token);
  if(!input||!valid(input.organizationId)||!valid(input.sourceId)||!valid(input.farm)||input.source!=='agent-v1'||!Number.isSafeInteger(input.sourceVersion)||input.sourceVersion<1||!Array.isArray(input.fields)||input.fields.length>100||!input.fields.every(valid)||!Array.isArray(input.actions)||!input.actions.length||!input.actions.every(x=>['view','download'].includes(x))||(input.expiresAt!=null&&(!Number.isSafeInteger(input.expiresAt)||input.expiresAt<=Date.now())))throw Error('INVALID_GRANT');
  const id=randomUUID(),g={id,organizationId:input.organizationId,source:'agent-v1',sourceId:input.sourceId,sourceVersion:input.sourceVersion,farm:input.farm,fields:[...new Set(input.fields)],actions:[...new Set(input.actions)],status:'approved',expiresAt:input.expiresAt??null,revokedAt:null};
  this.transaction(()=>{this.db.prepare('INSERT INTO grants VALUES(?,?,?)').run(id,g.organizationId,JSON.stringify(g));this.audit(s.userId,'grant.approve',id)});return id;
 }
 revoke(token,id){const s=this.admin(token);this.transaction(()=>{const row=this.db.prepare('SELECT value FROM grants WHERE id=?').get(id);if(!row)throw Error('NOT_FOUND');const g=JSON.parse(row.value);g.revokedAt=Date.now();this.db.prepare('UPDATE grants SET value=? WHERE id=?').run(JSON.stringify(g),id);this.audit(s.userId,'grant.revoke',id)})}
 readRecord(token,id,reader){return this.transaction(()=>{const s=this.session(token),row=this.db.prepare('SELECT value FROM grants WHERE id=?').get(id);if(!s||!row)return null;const g=JSON.parse(row.value),m=this.membership(s,g.organizationId);if(!allowed(s,m,g,'view'))return null;const result=reader.read(s,m,g);if(result)this.audit(s.userId,'record.view',id);return result})}
 createTicket(token,org,subject,body){const s=this.session(token),m=this.membership(s,org);if(m?.status!=='active')throw Error('FORBIDDEN');if(typeof subject!=='string'||!subject.trim()||subject.length>200||typeof body!=='string'||!body.trim()||body.length>10000)throw Error('INVALID_TICKET');const id=randomUUID();this.transaction(()=>{this.db.prepare('INSERT INTO tickets VALUES(?,?,?,?,?,?)').run(id,org,s.userId,subject.trim(),body.trim(),Date.now());this.audit(s.userId,'ticket.create',id)});return id}
 tickets(token,org){const s=this.session(token);if(this.membership(s,org)?.status!=='active')throw Error('FORBIDDEN');return this.db.prepare('SELECT id,subject,body,created FROM tickets WHERE org_id=? ORDER BY created DESC LIMIT 100').all(org)}
 auditLog(token){this.admin(token);return this.db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all()}
}

