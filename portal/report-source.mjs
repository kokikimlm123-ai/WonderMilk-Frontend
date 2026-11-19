import {spawnSync} from 'node:child_process';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {DriveReports,DRIVE_SCOPE} from './drive-reports.mjs';

// Windows DPAPI binds the saved credential to this Windows user and machine.
function protect(text,decrypt=false){
 if(process.platform!=='win32')throw Error('SOURCE_VAULT_UNAVAILABLE');
 const action=decrypt?'Unprotect':'Protect';
 const script="Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $result=[Security.Cryptography.ProtectedData]::"+action+"($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($result))";
 const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{input:Buffer.from(text).toString('base64'),encoding:'utf8',windowsHide:true,timeout:15000});
 if(result.status!==0)throw Error('SOURCE_VAULT_UNAVAILABLE');
 return Buffer.from(result.stdout.trim(),'base64');
}
export function windowsVault(path){
 return {
  async load(){try{return JSON.parse(protect(await readFile(path),true).toString('utf8'))}catch(e){if(e.code==='ENOENT')return null;throw Error('SOURCE_VAULT_UNAVAILABLE')}},
  async save(value){const bytes=protect(JSON.stringify(value));await writeFile(path+'.tmp',bytes);await rename(path+'.tmp',path)}
 };
}
export class PortalReportSource {
 constructor(folder,{clientId,clientSecret,vault,isManager,fetcher=fetch}){
  this.folder=folder;this.clientId=clientId;this.clientSecret=clientSecret;this.vault=vault;this.isManager=isManager;this.fetcher=fetcher;
  this.drive=new DriveReports(folder,{fetcher});this.key='portal-report-source';this.saved=null;this.refreshing=null;
 }
 async init(){this.saved=await this.vault.load();return this}
 connect(){} // Customer OAuth tokens are never used for the central source.
 async connectSource(provider,email){
  if(!this.isManager(email))throw Error('SOURCE_MANAGER_REQUIRED');
  if(!provider.refresh_token||!provider.scope?.split(' ').includes(DRIVE_SCOPE))throw Error('SOURCE_CONSENT_REQUIRED');
  const candidate=new DriveReports(this.folder,{fetcher:this.fetcher});
  candidate.connect(this.key,provider);
  await candidate.list(this.key,'*'); // Verify the configured folder before replacing a working source.
  const saved={email,refreshToken:provider.refresh_token,scope:DRIVE_SCOPE,clientId:this.clientId,folder:this.folder};
  await this.vault.save(saved);this.saved=saved;this.drive=candidate;
 }
 async ensure(){
  if(!this.saved||!this.isManager(this.saved.email)||this.saved.clientId!==this.clientId||this.saved.folder!==this.folder)throw Error('REPORT_SOURCE_REQUIRED');
  try{this.drive.token(this.key);return}catch{}
  if(!this.refreshing)this.refreshing=this.refresh().finally(()=>{this.refreshing=null});
  await this.refreshing;
 }
 async refresh(){
  const response=await this.fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:this.clientId,client_secret:this.clientSecret,refresh_token:this.saved.refreshToken,grant_type:'refresh_token'}),signal:AbortSignal.timeout(15000),redirect:'error'});
  if(!response.ok)throw Error(response.status===400||response.status===401?'REPORT_SOURCE_RECONNECT_REQUIRED':'DRIVE_UNAVAILABLE');
  const data=await response.json();
  this.drive.connect(this.key,{...data,scope:data.scope??this.saved.scope});
  try{this.drive.token(this.key)}catch{throw Error('REPORT_SOURCE_RECONNECT_REQUIRED')}
 }
 async run(action){await this.ensure();try{return await action()}catch(e){if(e.message==='DRIVE_RECONNECT_REQUIRED'){this.drive.tokens.delete(this.key);throw Error('REPORT_SOURCE_RECONNECT_REQUIRED')}throw e}}
 async list(_session,code){return this.run(()=>this.drive.list(this.key,code))}
 async pdf(_session,code,id){return this.run(()=>this.drive.pdf(this.key,code,id))}
}
