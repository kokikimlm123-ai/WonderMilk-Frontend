const sheetId='1GCuSSsJ68g2y2woQMaKrouaXHjHV5ssF-sZ_ILjBIFo';
const dayMs=86400000;
function day(s){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return null;
 const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?t:null;
}
export function summarizeDailyMilk(rows,farm){
 const h=rows[0]||[];
 if(h[0]!=='Farm'||h[1]!=='Date (YYYY-MM-DD)'||h[2]!=='Cow ID'||h[6]!=='Daily Milk Total (kg)'||h[7]!=='Record Status'||rows.length>=20000)throw Error('MILK_SOURCE_LAYOUT');
 const input=new Map(),partial=new Map();
 const number=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
 for(const r of rows.slice(1)){
  if(r[0]!==farm)continue;
  const t=day(r[1]),cow=String(r[2]??'').trim(),total=r[6];
  if(t===null||!cow)continue;
  const key=t+'|'+cow;
  if(r[7]==='Verified'&&number(total)){
   const prior=input.get(key);
   if(prior){if(prior.total!==total)prior.conflict=true;continue;}
   input.set(key,{t,cow,total,conflict:false});continue;
  }
  if(r[7]!=='Needs review'||number(total)||/conflicting|date not confirmed|ear tag unclear|not matched|timestamp only/i.test(String(r[9]??'')))continue;
  const eligible=number(r[3])!==number(r[4]);
  if(!eligible)continue;
  const session=number(r[3])?'AM':'PM',value=number(r[3])?r[3]:r[4];
  const pkey=key+'|'+session,prior=partial.get(pkey);
  if(prior){if(prior.value!==value)prior.conflict=true;continue;}
  partial.set(pkey,{t,cow,value,session,conflict:false});
 }
 const days=[...input.values()].filter(x=>!x.conflict);
 const newer=(a,b)=>!b||a.t>b.t;
 const newest=days.length?days.reduce((m,x)=>Math.max(m,x.t),-Infinity):null;
 const first=newest===null?null:newest-6*dayMs, all=new Map(), latestFull=new Map(), latestPartial=new Map();
 for(const a of days){
  const {cow,t,total}=a;
  if(newer(a,latestFull.get(cow)))latestFull.set(cow,a);
  if(t<first)continue;
  const p=all.get(cow)||{sum:0,n:0};p.sum+=total;p.n++;all.set(cow,p);
 }
 for(const a of partial.values()){
  if(a.conflict||input.has(a.t+'|'+a.cow)||latestFull.has(a.cow))continue;
  const prior=latestPartial.get(a.cow);
  if(newer(a,prior)||(a.t===prior?.t&&a.session==='PM'))latestPartial.set(a.cow,a);
 }
 const fmt=t=>new Date(t).toISOString().slice(0,10), result=new Map();
 for(const [cow,p] of all)result.set(cow,{average:Number((p.sum/p.n).toFixed(2))});
 for(const [cow,a] of latestFull)if(!result.has(cow))result.set(cow,{latestDailyMilkKg:a.total,latestDailyMilkDate:fmt(a.t)});
 for(const [cow,a] of latestPartial)if(!result.has(cow))result.set(cow,{latestSingleMilkingKg:a.value,latestSingleMilkingDate:fmt(a.t),latestSingleMilkingSession:a.session});
 if(!result.size)return {status:'empty'};
 return {status:'ready',start:first===null?null:fmt(first),end:newest===null?null:fmt(newest),byCow:Object.fromEntries(result)};
}
export async function readDailyMilk(farm,source,fetcher){
 if(farm!=='Farm 2'&&farm!=='Farm 4')return null;
 try{
  const url='https://sheets.googleapis.com/v4/spreadsheets/'+sheetId+'/values/'+encodeURIComponent("'Daily Milk'!A1:J20000")+'?valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS';
  const res=await fetcher(url,{headers:{Authorization:'Bearer '+source.drive.token(source.key)},signal:AbortSignal.timeout(7000),redirect:'error'});
  if(!res.ok)return {status:'unavailable'};
  return summarizeDailyMilk((await res.json()).values||[],farm);
 }catch{return {status:'unavailable'}}
}
