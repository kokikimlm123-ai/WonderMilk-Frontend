
import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {PortalStore} from './store.mjs';
import {googleAuth} from './google-auth.mjs';
import {DRIVE_SCOPE,reportScope} from './drive-reports.mjs';
import {LiveFarms} from './live-farms.mjs';
import {PortalReportSource,windowsVault} from './report-source.mjs';
import {reportsForCode} from './lab-reports.mjs';
import {validateUsers,canViewFarm,publicProfile,farmCSV} from './portal-access.mjs';
import {farmWorkbook} from './farm-export.mjs';

export function createFarm2Server(snapshot,{clientId,clientSecret,origin='http://localhost:4174',labCatalog=null,customerCodes={},liveDrive=null,users,farmSnapshots=[],liveFarms=null,gatewaySecret=null}={}){
 if(!snapshot||typeof snapshot.farm!=='string'||!Array.isArray(snapshot.records))throw Error('INVALID_SOURCE');
 // Production loads users.json explicitly; farm records require management for every account.
 const profiles=validateUsers(users??{'mahasein6@gmail.com':{role:'client_a',farms:['Farm 2'],labCode:customerCodes['mahasein6@gmail.com']||'RKS'}});
 const farms=new Map([snapshot,...farmSnapshots].map(s=>{if(!s||typeof s.farm!=='string'||!Array.isArray(s.records))throw Error('INVALID_SOURCE');return [s.farm,s]}));
 const store=new PortalStore(':memory:'),subjects=new Map();
 function authorizeIdentity(identity){
  const email=typeof identity.email==='string'?identity.email.toLowerCase():'';
  if(identity.email_verified!==true||!Object.hasOwn(profiles,email)||typeof identity.sub!=='string'||!identity.sub)throw Error('ACCOUNT_NOT_APPROVED');
  subjects.set('google:'+identity.sub,email);
 }
 const auth=clientId&&clientSecret?googleAuth({clientId,clientSecret,origin,store,authorizeIdentity,driveScope:liveDrive?DRIVE_SCOPE:null,sourceEnabled:Boolean(liveDrive?.connectSource),onSession:liveDrive?async(token,data,identity,options)=>{if(options.source){const email=identity.email.toLowerCase();if(profiles[email]?.role!=='management')throw Error('SOURCE_MANAGER_REQUIRED');await liveDrive.connectSource(data,email);store.audit('google:'+identity.sub,'lab.source.connect','approved-lab-folder');}else liveDrive.connect(token,data)}:null}):null;
 const server=createServer(async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  try{
   const url=new URL(req.url,origin);
   if(gatewaySecret&&url.pathname!=='/api/config'){
    const provided=Buffer.from(String(req.headers['x-wm-gateway']||'')),expected=Buffer.from(gatewaySecret);
    if(provided.length!==expected.length||!timingSafeEqual(provided,expected))return send(403,{error:'PORTAL_GATEWAY_REQUIRED'});
    req.headers.host=new URL(origin).host;
   }
   if(auth&&['/api/auth/google','/api/auth/google/callback'].includes(url.pathname))return auth(req,res,url);
   if(req.method!=='GET')return send(405,{error:'METHOD_NOT_ALLOWED'});
   if(url.pathname==='/api/config')return send(200,{googleEnabled:Boolean(auth)});
   const pdfMatch=url.pathname.match(/^\/api\/lab-reports\/([A-Za-z0-9_-]+)\/pdf$/);
   const farmRoutes=['/api/farms','/api/farm-data','/api/farm-data.csv'];
   const privateRoutes=['/api/me',...farmRoutes,'/api/lab-reports'];
   if(privateRoutes.includes(url.pathname)||pdfMatch){
    const tokens=(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('__Host-wm_session='));
    const sessionToken=tokens.length===1?tokens[0].slice('__Host-wm_session='.length):'';
    const session=store.session(sessionToken);
    if(!session)return send(401,{error:'SIGN_IN_REQUIRED'});
    const email=subjects.get(session.userId),profile=email?profiles[email]:null;
    if(!profile)return send(403,{error:'ACCOUNT_NOT_APPROVED'});
    if(farmRoutes.includes(url.pathname)&&!canViewFarm(profile))return send(403,{error:'FARM_ACCESS_DENIED'});
    if(url.pathname==='/api/me')return send(200,{...publicProfile(profile),centralReports:Boolean(liveDrive?.connectSource)});
    if(url.pathname==='/api/farms'){
     return send(200,{farms:[...farms.keys()],scope:'all-connected'});
    }
    if(url.pathname==='/api/lab-reports'||pdfMatch){
     const code=profile.labCode;
     if(liveDrive){
      const scope=reportScope(email,profile);
      if(pdfMatch){
       const bytes=await liveDrive.pdf(sessionToken,scope,pdfMatch[1]);
       if(!store.session(sessionToken))return send(401,{error:'SIGN_IN_REQUIRED'});
       store.audit(session.userId,'lab.pdf.view',pdfMatch[1]);
       res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':(url.searchParams.get('download')==='1'?'attachment':'inline')+'; filename="lab-report.pdf"','Content-Length':bytes.length});
       return res.end(bytes);
      }
      const result=await liveDrive.list(sessionToken,scope);
      if(!store.session(sessionToken))return send(401,{error:'SIGN_IN_REQUIRED'});
      store.audit(session.userId,'lab.catalog.view',code);
      return send(200,result);
     }
     if(pdfMatch)return send(503,{error:'LIVE_DRIVE_REQUIRED'});
     if(!labCatalog)return send(503,{error:'LAB_SOURCE_NOT_CONFIGURED'});
     store.audit(session.userId,'lab.catalog.view',code);
     const reports=code==='*'?[...new Set(labCatalog.reports.map(r=>r.code))].flatMap(c=>reportsForCode(labCatalog,c)):reportsForCode(labCatalog,code);
     return send(200,{code,retrievedAt:labCatalog.retrievedAt,reports});
    }
    const farm=url.searchParams.get('farm')||farms.keys().next().value;
    if(!farm||!farms.has(farm))return send(404,{error:'NOT_FOUND'});
    const data=liveFarms?await liveFarms.get(farm):farms.get(farm);
    if(!store.session(sessionToken))return send(401,{error:'SIGN_IN_REQUIRED'});
    store.audit(session.userId,url.pathname.endsWith('.csv')?'farm.download':'farm.view',farm);
    if(url.pathname.endsWith('.csv')){
     const fileName=String(farm).replace(/[^a-z0-9]+/gi,'-').toLowerCase();
     if(url.searchParams.get('format')==='xlsx'){
      const history=liveFarms?await liveFarms.exportHistory(farm):null;
      const file=await farmWorkbook(data,history);
      if(!store.session(sessionToken))return send(401,{error:'SIGN_IN_REQUIRED'});
      res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="'+fileName+'-complete-records.xlsx"','Content-Length':file.length});
      return res.end(file);
     }
     res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+fileName+'-cow-records.csv"'});
     return res.end(farmCSV(data));
    }
    return send(200,data);
   }
   const assets={'/wm-lab-logo.png':['wm-lab-logo.png','image/png'],'/usgbc-logo.jpg':['usgbc-logo.jpg','image/jpeg'],'/cvas-logo.png':['cvas-logo.png','image/png'],'/wonder-milk-logo.png':['wonder-milk-logo.png','image/png'],'/':['farm2.html','text/html'],'/farm2.js':['farm2.js','text/javascript'],'/style.css':['style.css','text/css']};
   const asset=assets[url.pathname];if(!asset)return send(404,{error:'NOT_FOUND'});
   const bytes=await readFile(new URL('./public/'+asset[0],import.meta.url));
   res.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8'});res.end(bytes);
  }catch(error){
   const codes={FARM_LAYOUT_CHANGED:502,FARM_INVALID_COW_ID:502,FARM_SOURCE_TOO_LARGE:413,FARM_SOURCE_CHANGED:409,FARM_SHEETS_ACCESS_REQUIRED:403,FARM_RATE_LIMITED:429,FARM_SOURCE_UNAVAILABLE:502,REPORT_SOURCE_REQUIRED:503,REPORT_SOURCE_RECONNECT_REQUIRED:503,DRIVE_RECONNECT_REQUIRED:428,DRIVE_ACCESS_OR_API_REQUIRED:403,REPORT_NOT_FOUND:404,DRIVE_RATE_LIMITED:429,REPORT_TOO_LARGE:413,REPORT_CHANGED:409,DRIVE_RESULTS_INCOMPLETE:502,INVALID_PDF:502,DRIVE_UNAVAILABLE:502};
   const status=codes[error.message]||500;
   if(!res.headersSent)send(status,{error:status===500?'INTERNAL_ERROR':error.message});else res.end();
  }
 });
 server.on('close',()=>store.close());
 return {server,store,authorizeIdentity};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const path=process.env.WM_GOOGLE_CREDENTIAL_FILE;
 if(!path)throw Error('Set WM_GOOGLE_CREDENTIAL_FILE to your private OAuth Web application JSON file.');
 const credential=JSON.parse(await readFile(path,'utf8')).web;
 const origin='http://localhost:4174';
 if(!credential?.redirect_uris?.includes(origin+'/api/auth/google/callback'))throw Error('OAuth redirect URI must include http://localhost:4174/api/auth/google/callback');
 const snapshot=JSON.parse(await readFile(new URL('./.local/farm2-snapshot.json',import.meta.url),'utf8'));
 const labCatalog=JSON.parse(await readFile(new URL('./.local/lab-catalog.json',import.meta.url),'utf8'));
 const users=JSON.parse(await readFile(new URL('./.local/users.json',import.meta.url),'utf8'));
 const farmSnapshots=JSON.parse(await readFile(new URL('./.local/additional-farms.json',import.meta.url),'utf8')).filter(source=>source.farm==='Farm 4');
 const profiles=validateUsers(users);
 const liveDrive=await new PortalReportSource('1TsNdAJTNcKsO8bJFzid3Yl14YMNKxkU9',{clientId:credential.client_id,clientSecret:credential.client_secret,vault:windowsVault(fileURLToPath(new URL('./.local/report-source.dpapi',import.meta.url))),isManager:email=>profiles[email]?.role==='management'}).init();
 const {server}=createFarm2Server(snapshot,{clientId:credential.client_id,clientSecret:credential.client_secret,origin,labCatalog,users,farmSnapshots,liveDrive,liveFarms:new LiveFarms(liveDrive)});
 server.listen(4174,'127.0.0.1',()=>console.log('Wonder Milk Customer Portal: '+origin));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close());
}
