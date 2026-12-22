
const roles=new Set(['management','client_a','client_b']);
export function validateUsers(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('INVALID_USERS');
 const result=Object.create(null);
 for(const [email,value] of Object.entries(input)){
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email!==email.toLowerCase()||!value||!roles.has(value.role))throw Error('INVALID_USER_PROFILE');
  const farms=value.farms||[];
  if(!Array.isArray(farms)||farms.some(f=>typeof f!=='string'||!f.trim()||f==='*'))throw Error('INVALID_FARMS');
  if(value.role==='client_b'&&farms.length)throw Error('LAB_ONLY_ACCOUNT_HAS_FARMS');
  if(value.role!=='management'&&!/^[A-Z0-9]+$/.test(value.labCode||''))throw Error('INVALID_LAB_CODE');
  result[email]={role:value.role,farms:value.role==='management'?[]:[...new Set(farms)],labCode:value.role==='management'?'*':value.labCode};
 }
 return result;
}
export function canViewFarm(profile){return profile?.role==='management'}
export function publicProfile(profile){return {role:profile.role,canViewFarms:canViewFarm(profile),labCode:profile.labCode}}
export function farmSummary(records,farm,asOf){
 const stage=r=>{
  const g=String(r.herd||'').trim();
  if(/(?:^|\s-\s)milking cow$/i.test(g))return 'milking';
  if(/(?:^|\s-\s)dry cow$/i.test(g))return 'dry';
  if(/colostrum\s*\/\s*sick cow/i.test(g))return 'fresh-pen';
  return '';
 };
 const byCow=new Map();
 for(const r of records){
  const id=String(r.cowId??'').trim(),s=stage(r);
  if(!id||!s)continue;
  const group=byCow.get(id)||[];group.push({r,s});byCow.set(id,group);
 }
 const pregnantStatus=r=>/^(?:\d+(?:\.\d+)?\s+(?:days?|months?)\s+)?pregnant$/i.test(String(r.reproductionStatus||'').trim());
 const bredStatus=r=>/^(?:\d+(?:\.\d+)?\s+days?\s+)?(?:bred|breded|breeded)$/i.test(String(r.reproductionStatus||'').trim());
 const cows=[...byCow.values()].filter(g=>g.every(x=>x.s==='milking')||g.every(x=>x.s==='dry'));
 const milking=cows.filter(g=>g[0].s==='milking'), dry=cows.filter(g=>g[0].s==='dry').length;
 const pregnant=cows.filter(g=>g.every(x=>pregnantStatus(x.r))).length;
 const bred=cows.filter(g=>g.every(x=>bredStatus(x.r))).length;
 const getDIM=r=>String(r.sourceDIM??'').trim();
 const dims=milking.flatMap(g=>{const values=[...new Set(g.map(x=>getDIM(x.r)).filter(v=>/^\d+(?:\.\d+)?$/.test(v)).map(Number).filter(Number.isFinite))];return values.length===1?values:[]});
 const validDate=(y,m,d)=>{const stamp=Date.UTC(y,m-1,d),test=new Date(stamp);return test.getUTCFullYear()===y&&test.getUTCMonth()+1===m&&test.getUTCDate()===d?stamp:null};
 const parseCalving=v=>{
  const s=String(v??'').trim();
  const iso=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
  if(iso)return validDate(...iso.slice(1).map(Number));
  const slash=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);if(!slash)return null;
  let [a,b,y]=slash.slice(1).map(Number);if(y<100)y+=2000;
  return farm==='Ryokusan'?validDate(y,b,a):validDate(y,a,b);
 };
 const check=new Date(asOf??Date.now());const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(Number.isFinite(+check)?check:Date.now()).map(p=>[p.type,p.value]));
 const today=Date.UTC(+parts.year,+parts.month-1,+parts.day);
 let vwp=0,validCalving=0;
 for(const g of byCow.values()){
  const dates=[...new Set(g.map(x=>parseCalving(x.r.calvingDate)).filter(d=>d!==null&&d<=today))];
  if(!dates.length)continue;
  validCalving++;const days=(today-Math.max(...dates))/86400000;if(days<45)vwp++;
 }
 return {total:cows.length,pregnant,bred,dry,milking:milking.length,validDIM:dims.length,vwp,validCalving,percent:cows.length?(pregnant/cows.length*100).toFixed(1)+'%':'—',average:dims.length?(dims.reduce((a,b)=>a+b,0)/dims.length).toFixed(1):'—'};
}
export function farmExportRows(snapshot){
 const fields=['farm','cowId','fulinkNumber','barn','reproductionStatus','event','herd','birthDate','lastAI','lastDry','calvingDate','lactation','sourceDIM','milkDisplayKg','milkDisplayBasis','milkDisplayDate','last7DaysAverageMilkKgPerDay','last7DaysStart','last7DaysEnd','latestDailyMilkKg','latestDailyMilkDate','latestSingleMilkingKg','latestSingleMilkingSession','latestSingleMilkingDate','sourceRow'];
 const rows=snapshot.records.map(r=>{
  const row={...r,farm:snapshot.farm,last7DaysAverageMilkKgPerDay:r.averageMilk,last7DaysStart:Number.isFinite(r.averageMilk)?snapshot.milk?.start:null,last7DaysEnd:Number.isFinite(r.averageMilk)?snapshot.milk?.end:null};
  if(Number.isFinite(r.averageMilk)){row.milkDisplayKg=r.averageMilk;row.milkDisplayBasis='7-day average';row.milkDisplayDate=snapshot.milk?.end}
  else if(Number.isFinite(r.latestDailyMilkKg)){row.milkDisplayKg=r.latestDailyMilkKg;row.milkDisplayBasis='Last confirmed full day';row.milkDisplayDate=r.latestDailyMilkDate}
  else if(Number.isFinite(r.latestSingleMilkingKg)){row.milkDisplayKg=r.latestSingleMilkingKg;row.milkDisplayBasis=(r.latestSingleMilkingSession||'Single')+' only (not daily total)';row.milkDisplayDate=r.latestSingleMilkingDate}
  else row.milkDisplayBasis=snapshot.milk?.status==='unavailable'?'Milk source unavailable':'No verified milk reading';
  return fields.map(f=>row[f]??null);
 });
 return {fields,rows};
}
export function farmCSV(snapshot){
 const {fields,rows}=farmExportRows(snapshot);
 const cell=value=>{let s=String(value??'');if(/^[\s]*[=+\-@]/.test(s)&&s!=='-')s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
 return '\uFEFF'+[fields,...rows].map(r=>r.map(cell).join(',')).join('\r\n');
}
