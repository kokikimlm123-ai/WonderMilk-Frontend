const sheetId='1GCuSSsJ68g2y2woQMaKrouaXHjHV5ssF-sZ_ILjBIFo';
const columns=['Farm','Date (YYYY-MM-DD)','056 APP — AM (kg)','056 APP — PM (kg)','5529 Racha — AM (kg)','5529 Racha — PM (kg)','Daily herd production total (kg)','Record status'];
const num=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const dateOK=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export function herdProductionRows(rows,farm){
 if(!columns.every((h,i)=>rows[0]?.[i]===h)||rows.length>6000)throw Error('HERD_PRODUCTION_SOURCE_LAYOUT');
 const map=new Map();
 for(const r of rows.slice(1)){
  if(r[0]!==farm||!dateOK(r[1]))continue;
  const rec={date:r[1],status:'review'};
  const vals=r.slice(2,6);
  if(r[7]==='Verified reading'&&vals.length===4&&vals.every(num)&&num(r[6])&&Math.abs(vals.reduce((a,b)=>a+b,0)-r[6])<0.005){
   rec.am=Number((r[2]+r[4]).toFixed(2));rec.pm=Number((r[3]+r[5]).toFixed(2));rec.total=r[6];rec.status='verified';
  }else if(r[7]==='Confirmed farm total'&&vals.length===4&&vals.every(v=>v==null||v==='')&&num(r[6])){
   // A directly supplied whole-farm daily total has no milking breakdown.
   rec.total=r[6];rec.status='verified';
  }
  const prev=map.get(rec.date);
  if(!prev)map.set(rec.date,rec);
  else if(prev.status!==rec.status||prev.total!==rec.total||prev.am!==rec.am||prev.pm!==rec.pm)map.set(rec.date,{date:rec.date,status:'review'});
 }
 return {status:map.size?'ready':'empty',rows:[...map.values()].sort((a,b)=>b.date.localeCompare(a.date))};
}
export function summarizeHerdProduction(data){
 const rows=data.rows||[];
 const end=rows.find(r=>r.status==='verified')?.date;
 if(!end)return {status:data.status==='empty'?'empty':'incomplete'};
 const start=new Date(Date.parse(end+'T00:00:00Z')-2*86400000).toISOString().slice(0,10);
 const selected=rows.filter(r=>r.status==='verified'&&r.date>=start&&r.date<=end);
 const kg=Number(selected.reduce((a,r)=>a+r.total,0).toFixed(2));
 return {status:'ready',start,end,completeDays:selected.length,kg,latestPending:rows.find(r=>r.status==='review'&&r.date>end)?.date||null};
}
export async function readHerdProduction(farm,source,fetcher){
 if(!['Farm 2','Farm 4'].includes(farm))return null;
 try{
  const url='https://sheets.googleapis.com/v4/spreadsheets/'+sheetId+'/values/'+encodeURIComponent("'Daily Herd Milk'!A:H")+'?valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS';
  const r=await fetcher(url,{headers:{Authorization:'Bearer '+source.drive.token(source.key)},signal:AbortSignal.timeout(7000),redirect:'error'});
  if(!r.ok)return {status:'unavailable'};
  const out=herdProductionRows((await r.json()).values||[],farm);
  return out.status==='empty'?null:summarizeHerdProduction(out);
 }catch{return {status:'unavailable'};}
}
