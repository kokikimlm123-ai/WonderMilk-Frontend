import {randomBytes,createHash,createPublicKey,verify} from 'node:crypto';
import {sessionCookie} from './http-api.mjs';
const random=()=>randomBytes(32).toString('base64url');
export function validateGoogleToken(token,keys,{clientId,nonce,now=Date.now()}){
 if(typeof token!=='string'||token.length>20000)throw Error('INVALID_ID_TOKEN');
 const parts=token.split('.');if(parts.length!==3)throw Error('INVALID_ID_TOKEN');
 const [h,p,s]=parts;const header=JSON.parse(Buffer.from(h,'base64url')),claims=JSON.parse(Buffer.from(p,'base64url'));
 if(header.alg!=='RS256'||typeof header.kid!=='string')throw Error('INVALID_SIGNATURE');
 const jwk=keys.find(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.use||k.use==='sig')&&(!k.alg||k.alg==='RS256'));
 if(!jwk||!verify('RSA-SHA256',Buffer.from(h+'.'+p),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(s,'base64url')))throw Error('INVALID_SIGNATURE');
 if(!['https://accounts.google.com','accounts.google.com'].includes(claims.iss)||claims.aud!==clientId||(claims.azp&&claims.azp!==clientId)||!Number.isFinite(claims.exp)||claims.exp*1000<=now||!Number.isFinite(claims.iat)||claims.iat*1000>now+60000||claims.nonce!==nonce||typeof claims.sub!=='string'||!claims.sub||claims.sub.length>255||claims.email_verified!==true)throw Error('INVALID_CLAIMS');
 return claims;
}
export function googleAuth({clientId,clientSecret,origin,store,authorizeIdentity,onSession,driveScope,sourceEnabled=false,fetcher=fetch}){
 const base=new URL(origin);if(base.origin!==origin||(base.protocol!=='https:'&&base.hostname!=='localhost'))throw Error('INVALID_ORIGIN');
 if(!clientId?.endsWith('.apps.googleusercontent.com')||!clientSecret)throw Error('INVALID_CLIENT');
 const callback=origin+'/api/auth/google/callback',pending=new Map();let keys=[],keyExpiry=0;
 const cookie=(value,age)=>`__Host-wm_oauth=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
 const redirect=(res,url,cookies)=>{res.writeHead(303,{Location:url,...(cookies?{'Set-Cookie':cookies}:{})});res.end()};
 return async(req,res,url)=>{
  if(req.method!=='GET'){res.writeHead(405);res.end();return}
  if(url.pathname==='/api/auth/google'){
   if(req.headers.host!==base.host)return redirect(res,origin+'/api/auth/google');
   const now=Date.now();for(const [k,v] of pending)if(v.expires<=now)pending.delete(k);
   if(pending.size>=1000){res.writeHead(429);res.end();return}
   const wantsSource=sourceEnabled&&url.searchParams.get('source')==='1';
   const wantsDrive=Boolean(driveScope&&(wantsSource||url.searchParams.get('drive')==='1'));
   const state=random(),nonce=random(),binding=random(),verifier=random();
   pending.set(state,{nonce,binding,verifier,wantsSource,expires:now+300000});
   const target=new URL('https://accounts.google.com/o/oauth2/v2/auth');
   target.search=new URLSearchParams({client_id:clientId,redirect_uri:callback,response_type:'code',scope:'openid email profile'+(wantsDrive?' '+driveScope:''),state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:wantsDrive?'consent select_account':'select_account'}).toString();
   if(wantsSource)target.searchParams.set('access_type','offline');
   return redirect(res,target.href,[cookie(binding,300)]);
  }
  const state=url.searchParams.get('state'),attempt=pending.get(state);pending.delete(state);
  const bindings=(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('__Host-wm_oauth=')).map(x=>x.slice('__Host-wm_oauth='.length));
  try{
   if(req.headers.host!==base.host||!attempt||attempt.expires<=Date.now()||bindings.length!==1||bindings[0]!==attempt.binding||url.searchParams.has('error')||url.searchParams.getAll('code').length!==1||url.searchParams.getAll('state').length!==1)throw Error('INVALID_CALLBACK');
   const code=url.searchParams.get('code');if(!code||code.length>4096)throw Error('INVALID_CODE');
   const response=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,code,code_verifier:attempt.verifier,redirect_uri:callback,grant_type:'authorization_code'}),signal:AbortSignal.timeout(10000),redirect:'error'});
   if(!response.ok)throw Error('TOKEN_EXCHANGE_FAILED');const data=await response.json();
   if(Date.now()>=keyExpiry){const r=await fetcher('https://www.googleapis.com/oauth2/v3/certs',{signal:AbortSignal.timeout(10000),redirect:'error'});if(!r.ok)throw Error('KEYS_UNAVAILABLE');keys=(await r.json()).keys;keyExpiry=Date.now()+300000;}
   const identity=validateGoogleToken(data.id_token,keys,{clientId,nonce:attempt.nonce});
   if(authorizeIdentity)await authorizeIdentity(identity);
   const userId='google:'+identity.sub;
   // Never link by email or promote a Google user to administrator automatically.
   store.db.prepare("INSERT OR IGNORE INTO users(id,role) VALUES(?,'customer')").run(userId);
   const token=store.issueSession(userId,{mfa:false});
   if(onSession)await onSession(token,data,identity,{source:attempt.wantsSource});
   store.audit(userId,'auth.google',userId);
   return redirect(res,origin+'/',[cookie('',0),sessionCookie(token)]);
  }catch{
   // Never expose authorization codes, provider responses or secrets in logs/URLs.
   return redirect(res,origin+'/?login=failed',[cookie('',0)]);
  }
 };
}
