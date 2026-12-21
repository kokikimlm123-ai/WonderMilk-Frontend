import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {join} from 'node:path';
import {createFarm2Server} from './farm2-server.mjs';
import {PortalReportSource} from './report-source.mjs';
import {LiveFarms} from './live-farms.mjs';
import {validateUsers} from './portal-access.mjs';
export function encryptedVault(path,keyHex){
 if(!/^[a-f0-9]{64}$/i.test(keyHex||''))throw Error('WM_VAULT_KEY must be 32 random bytes encoded as hex');
 const key=Buffer.from(keyHex,'hex');
 return {
  async load(){let bytes;try{bytes=await readFile(path)}catch(e){if(e.code==='ENOENT')return null;throw e}try{if(bytes.length<29)throw Error();const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8'))}catch{throw Error('SOURCE_VAULT_UNAVAILABLE')}},
  async save(value){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);const body=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);await writeFile(path+'.tmp',Buffer.concat([iv,cipher.getAuthTag(),body]),{mode:0o600});await rename(path+'.tmp',path)}
 };
}
export async function startCloud(env=process.env){
 const origin=env.WM_PUBLIC_ORIGIN,clientId=env.WM_GOOGLE_CLIENT_ID,clientSecret=env.WM_GOOGLE_CLIENT_SECRET;
 if(!origin||new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('WM_PUBLIC_ORIGIN must be an HTTPS origin');
 if(!/^[a-f0-9]{64}$/i.test(env.WM_GATEWAY_SECRET||''))throw Error('WM_GATEWAY_SECRET is required');
 if(!clientId||!clientSecret)throw Error('Google login credentials are required');
 const users=JSON.parse(env.WM_USERS_JSON||'{}');
 validateUsers(users);
 // Additional management grants are additive; keep all other accounts and their scopes.
 const managementAdditions=JSON.parse(env.WM_ADDITIONAL_MANAGEMENT_EMAILS_JSON||'[]');
 if(!Array.isArray(managementAdditions)||managementAdditions.some(e=>typeof e!=='string'||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)||e!==e.trim().toLowerCase()))throw Error('Invalid additional management account list');
 for(const email of managementAdditions)users[email]={role:'management'};
 const profiles=validateUsers(users);
 if(!Object.values(profiles).some(p=>p.role==='management'))throw Error('A management account is required');
 const dir=env.DATA_DIR||'/data';await mkdir(dir,{recursive:true});
 const vault=encryptedVault(join(dir,'report-source.enc'),env.WM_VAULT_KEY);
 const liveDrive=await new PortalReportSource('1TsNdAJTNcKsO8bJFzid3Yl14YMNKxkU9',{clientId,clientSecret,vault,isManager:email=>profiles[email]?.role==='management'}).init();
 const {server}=createFarm2Server({farm:'Farm 2',records:[]},{clientId,clientSecret,origin,users,farmSnapshots:[{farm:'Farm 4',records:[]}],liveDrive,liveFarms:new LiveFarms(liveDrive),gatewaySecret:env.WM_GATEWAY_SECRET});
 const port=Number(env.PORT||3000);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid PORT');
 server.listen(port,'0.0.0.0',()=>console.log('Wonder Milk Customer Portal ready'));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close());return server;
}