// HTTP adapter: identity and authorization are always loaded from PortalStore.
export function sessionCookie(token,maxAge=3600){
 if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('INVALID_TOKEN');
 if(!Number.isSafeInteger(maxAge)||maxAge<0||maxAge>86400)throw Error('INVALID_EXPIRY');
 return `__Host-wm_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))};
function token(req){const matches=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-wm_session='));return matches.length===1?matches[0].slice('__Host-wm_session='.length):''}
async function body(req){
 if(req.headers['content-type']?.split(';')[0].trim()!=='application/json')throw Error('UNSUPPORTED_MEDIA');
 const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>32768)throw Error('BODY_TOO_LARGE');chunks.push(chunk)}
 let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw Error('INVALID_JSON')}
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('INVALID_JSON');return data;
}
export function apiHandler({store,reader,origin}){
 const expected=new URL(origin);if(expected.protocol!=='https:' && !['localhost','127.0.0.1'].includes(expected.hostname))throw Error('HTTPS_REQUIRED');
 const writes=new Map();
 return async(req,res,url)=>{
  try{
   const credential=token(req),session=store.session(credential);
   if(!session)return json(res,401,{error:'SIGN_IN_REQUIRED'});
   if(!['GET','POST'].includes(req.method))return json(res,405,{error:'METHOD_NOT_ALLOWED'});
   if(req.method==='POST'){
    if(req.headers.origin!==expected.origin||req.headers['x-wm-request']!=='1')return json(res,403,{error:'REQUEST_ORIGIN_REJECTED'});
    const now=Date.now();for(const [key,value] of writes)if(value.until<=now)writes.delete(key);
    const rate=writes.get(session.userId)||{count:0,until:now+60000};
    if(rate.count>=30||(!writes.has(session.userId)&&writes.size>=10000))return json(res,429,{error:'RATE_LIMITED'});
    rate.count++;writes.set(session.userId,rate);
   }
   const path=url.pathname;
   if(req.method==='GET'&&path==='/api/session')return json(res,200,{userId:session.userId,role:session.role,expiresAt:session.expiresAt});
   if(req.method==='POST'&&path==='/api/logout'){
    store.logout(credential);res.setHeader('Set-Cookie','__Host-wm_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');return json(res,200,{ok:true});
   }
   if(req.method==='GET'&&/^\/api\/records\/[a-f0-9-]{36}$/.test(path)){
    if(!reader)return json(res,503,{error:'SOURCE_NOT_CONFIGURED'});
    const record=store.readRecord(credential,path.split('/').pop(),reader);
    return json(res,record?200:404,record?{record}:{error:'NOT_FOUND'});
   }
   if(path==='/api/tickets'){
    if(req.method==='GET')return json(res,200,{tickets:store.tickets(credential,url.searchParams.get('organizationId'))});
    const data=await body(req);return json(res,201,{id:store.createTicket(credential,data.organizationId,data.subject,data.body)});
   }
   if(path.startsWith('/api/admin/')){
    store.admin(credential);
    if(path==='/api/admin/audit'&&req.method==='GET')return json(res,200,{events:store.auditLog(credential)});
    if(req.method==='POST'){
     const data=await body(req);
     if(path==='/api/admin/memberships'){store.setMembership(credential,data.userId,data.organizationId,data.status);return json(res,200,{ok:true})}
     if(path==='/api/admin/grants')return json(res,201,{id:store.approve(credential,data)});
     if(path==='/api/admin/revoke'){if(typeof data.id!=='string')throw Error('INVALID_ID');store.revoke(credential,data.id);return json(res,200,{ok:true})}
    }
   }
   return json(res,404,{error:'NOT_FOUND'});
  }catch(error){
   const code=error.message;
   const status=code==='FORBIDDEN'?403:code==='NOT_FOUND'?404:code==='BODY_TOO_LARGE'?413:code==='UNSUPPORTED_MEDIA'?415:code.startsWith('INVALID_')?400:500;
   return json(res,status,{error:status===500?'INTERNAL_ERROR':code});
  }
 };
}
