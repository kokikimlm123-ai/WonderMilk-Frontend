import {apiHandler} from './http-api.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=new URL('./public/',import.meta.url);
const assets=new Map([['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/style.css',['style.css','text/css']]]);
export function createPortalServer(options={}){const api=options.store?apiHandler(options):null;return createServer(async(req,res)=>{
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/api/config' && req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({googleEnabled:Boolean(options.auth)}))}
 if(options.auth && ['/api/auth/google','/api/auth/google/callback'].includes(url.pathname))return options.auth(req,res,url);
 if(api && url.pathname.startsWith('/api/'))return api(req,res,url);
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{'Allow':'GET, HEAD'});return res.end();}
 const path=new URL(req.url,'http://localhost').pathname;
 if(path.startsWith('/api/')){res.writeHead(503,{'Content-Type':'application/json'});return res.end(JSON.stringify({error:'PORTAL_NOT_CONFIGURED'}));}
 const asset=assets.get(path);if(!asset){res.writeHead(404);return res.end();}
 try{const data=await readFile(new URL(asset[0],root));res.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8'});res.end(req.method==='HEAD'?undefined:data)}catch{res.writeHead(500);res.end();}
});}
if(process.argv[1]===fileURLToPath(import.meta.url))createPortalServer().listen(4173,'127.0.0.1',()=>console.log('Local design preview: http://127.0.0.1:4173'));


