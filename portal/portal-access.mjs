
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
export function farmCSV(snapshot){
 const fields=['cowId','barn','reproductionStatus','event','herd','birthDate','lastAI','lastDry','calvingDate','lactation','sourceDIM'];
 if(snapshot.milk)fields.push('last7DaysAverageMilkKgPerDay','last7DaysStart','last7DaysEnd','latestDailyMilkKg','latestDailyMilkDate','latestSingleMilkingKg','latestSingleMilkingSession','latestSingleMilkingDate');
 const cell=value=>{let s=String(value??'');if(/^[\s]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
 return '\uFEFF'+[fields.map(cell).join(','),...snapshot.records.map(r=>{const row={...r,last7DaysAverageMilkKgPerDay:r.averageMilk,last7DaysStart:snapshot.milk?.start,last7DaysEnd:snapshot.milk?.end};return fields.map(f=>cell(row[f])).join(',')})].join('\r\n');
}
