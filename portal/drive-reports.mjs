
import {createHash} from 'node:crypto';
export const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.readonly';
const fileFields='id,name,mimeType,parents,trashed,version,md5Checksum,size,capabilities(canDownload)';
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]+$/.test(id);
// Only the authenticated server can grant this additional report scope.
export function reportScope(email,profile){
 const code=profile.labCode;
 if(email==='mahasein6@gmail.com' && ['client_a','client_b'].includes(profile.role) && /^[A-Z0-9]+$/.test(code) && code!=='GOV'){
  return Object.freeze({code,government:true});
 }
 return code;
}
function baseCode(scope){return typeof scope==='string'?scope:scope?.code}
export function matchesReport(file,code,folder){
 const base=baseCode(code);
 const gov=code?.government===true && /^\d{6}-TH-GOV-[^/]+\.pdf$/i.test(file?.name||'');
 return (base==='*'||(typeof base==='string'&&/^[A-Z0-9]+$/.test(base)))&&file?.mimeType==='application/pdf'&&file.trashed===false&&file.parents?.includes(folder)&&typeof file.name==='string'&&(base==='*'||gov||file.name.toUpperCase().split(/[-_\s]+/).includes(base));
}
export class DriveReports{
 constructor(folder,{fetcher=fetch}={}){if(!validId(folder))throw Error('INVALID_FOLDER');this.folder=folder;this.fetcher=fetcher;this.tokens=new Map();}
 connect(sessionToken,provider){
  for(const [key,value] of this.tokens)if(value.expires<=Date.now())this.tokens.delete(key);
  if(typeof provider.access_token!=='string'||!provider.scope?.split(' ').includes(DRIVE_SCOPE))return;
  const seconds=Number(provider.expires_in);if(!Number.isFinite(seconds)||seconds<=30)return;
  this.tokens.set(sessionToken,{token:provider.access_token,expires:Date.now()+(Math.min(seconds,3600)-30)*1000});
 }
 token(sessionToken){const item=this.tokens.get(sessionToken);if(!item||item.expires<=Date.now()){this.tokens.delete(sessionToken);throw Error('DRIVE_RECONNECT_REQUIRED')}return item.token}
 async request(path,sessionToken,maxBytes=2*1024*1024){
  const response=await this.fetcher('https://www.googleapis.com/drive/v3/'+path,{headers:{Authorization:'Bearer '+this.token(sessionToken)},signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!response.ok){
   if(response.status===401){this.tokens.delete(sessionToken);throw Error('DRIVE_RECONNECT_REQUIRED')}
   if(response.status===403)throw Error('DRIVE_ACCESS_OR_API_REQUIRED');
   if(response.status===404)throw Error('REPORT_NOT_FOUND');
   if(response.status===429)throw Error('DRIVE_RATE_LIMITED');
   throw Error('DRIVE_UNAVAILABLE');
  }
  if(Number(response.headers.get('content-length'))>maxBytes){await response.body?.cancel();throw Error('REPORT_TOO_LARGE')}
  const chunks=[];let size=0;
  for await(const part of response.body){size+=part.length;if(size>maxBytes){await response.body.cancel().catch(()=>{});throw Error('REPORT_TOO_LARGE')}chunks.push(Buffer.from(part))}
  return Buffer.concat(chunks);
 }
 async json(path,sessionToken){return JSON.parse((await this.request(path,sessionToken)).toString('utf8'))}
 async list(sessionToken,code){
  if(baseCode(code)!=='*'&&!/^[A-Z0-9]+$/.test(baseCode(code)))throw Error('CUSTOMER_CODE_NOT_ASSIGNED');
  const folder=await this.json('files/'+this.folder+'?fields=id,mimeType,trashed&supportsAllDrives=true',sessionToken);
  if(folder.mimeType!=='application/vnd.google-apps.folder'||folder.trashed)throw Error('REPORT_NOT_FOUND');
  const reports=[],seen=new Set(),pages=new Set();let pageToken='';
  do{
   const params=new URLSearchParams({q:"'"+this.folder+"' in parents and trashed=false and mimeType='application/pdf'",fields:'nextPageToken,incompleteSearch,files('+fileFields+')',pageSize:'100',supportsAllDrives:'true',includeItemsFromAllDrives:'true'});
   if(pageToken)params.set('pageToken',pageToken);
   const page=await this.json('files?'+params,sessionToken);
   if(page.incompleteSearch)throw Error('DRIVE_RESULTS_INCOMPLETE');
   for(const file of page.files||[])if(validId(file.id)&&matchesReport(file,code,this.folder)&&!seen.has(file.id)){
    seen.add(file.id);reports.push({id:file.id,title:file.name,labId:file.name.match(/(\d{8})(?:\s*\(\d+\))?\.pdf$/i)?.[1]||'',url:'/api/lab-reports/'+file.id+'/pdf',canDownload:file.capabilities?.canDownload===true});
   }
   pageToken=page.nextPageToken||'';
   if(pageToken&&(pages.has(pageToken)||pages.size>=20))throw Error('DRIVE_RESULTS_INCOMPLETE');
   pages.add(pageToken);
  }while(pageToken);
  return {code:baseCode(code),retrievedAt:new Date().toISOString(),mode:'live',reports:reports.sort((a,b)=>a.title.localeCompare(b.title))};
 }
 async pdf(sessionToken,code,id){
  if(!validId(id))throw Error('REPORT_NOT_FOUND');
  const metadataPath='files/'+id+'?'+new URLSearchParams({fields:fileFields,supportsAllDrives:'true'});
  const before=await this.json(metadataPath,sessionToken);
  if(!matchesReport(before,code,this.folder)||before.capabilities?.canDownload!==true)throw Error('REPORT_NOT_FOUND');
  if(Number(before.size)>20*1024*1024)throw Error('REPORT_TOO_LARGE');
  const bytes=await this.request('files/'+id+'?alt=media&supportsAllDrives=true',sessionToken,20*1024*1024);
  if(bytes.subarray(0,5).toString()!=='%PDF-')throw Error('INVALID_PDF');
  const after=await this.json(metadataPath,sessionToken);
  if(!matchesReport(after,code,this.folder)||after.capabilities?.canDownload!==true||!before.version||before.version!==after.version)throw Error('REPORT_CHANGED');
  if(before.md5Checksum&&createHash('md5').update(bytes).digest('hex')!==before.md5Checksum)throw Error('REPORT_CHANGED');
  return bytes;
 }
}
