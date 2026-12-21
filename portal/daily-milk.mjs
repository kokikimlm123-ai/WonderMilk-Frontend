const sheetId='1GCuSSsJ68g2y2woQMaKrouaXHjHV5ssF-sZ_ILjBIFo';
const dayMs=86400000;
function day(s){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return null;
 const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?t:null;
}
export function summarizeDailyMilk(rows,farm){
 const h=rows[0]||[];
 if(h[0]!=='Farm'||h[1]!=='Date (YYYY-MM-DD)'||h[2]!=='Cow ID'||h[6]!=='Daily Milk Total (kg)'||h[7]!=='Record Status'||rows.length>=20000)throw Error('MILK_SOURCE_LAYOUT');
 const input=new Map();
 for(const r of rows.slice(1)){
  if(r[0]!==farm||r[7]!=='Verified')continue;
  const t=day(r[1]),cow=String(r[2]??'').trim(),total=r[6];
  if(t===null||!cow||typeof total!=='number'||!Number.isFinite(total)||total<0)continue;
  const key=t+'|'+cow,p=input.get(key);
  if(p){if(p.total!==total)p.conflict=true;continue}
  input.set(key,{t,cow,total,conflict:false});
 }
 const days=[...input.values()].filter(x=>!x.conflict);
 if(!days.length)return {status:'empty'};
 const newest=days.reduce((m,x)=>Math.max(m,x.t),0), first=newest-29*dayMs, all=new Map();
 for(const {cow,t,total} of days){
  if(t<first)continue;
  const p=all.get(cow)||{sum:0,n:0};p.sum+=total;p.n++;all.set(cow,p);
 }
 return {status:'ready',start:new Date(first).toISOString().slice(0,10),end:new Date(newest).toISOString().slice(0,10),
  byCow:Object.fromEntries([...all].map(([k,p])=>[k,{average:Number((p.sum/p.n).toFixed(2)),days:p.n}]))};
}
export async function readDailyMilk(farm,source,fetcher){
 if(farm!=='Farm 2'&&farm!=='Farm 4')return null;
 try{
  const url='https://sheets.googleapis.com/v4/spreadsheets/'+sheetId+'/values/'+encodeURIComponent("'Daily Milk'!A1:H20000")+'?valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS';
  const res=await fetcher(url,{headers:{Authorization:'Bearer '+source.drive.token(source.key)},signal:AbortSignal.timeout(7000),redirect:'error'});
  if(!res.ok)return {status:'unavailable'};
  return summarizeDailyMilk((await res.json()).values||[],farm);
 }catch{return {status:'unavailable'}}
}
