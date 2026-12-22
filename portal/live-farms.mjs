
import ExcelJS from 'exceljs';
import {readDailyMilk} from './daily-milk.mjs';
import {readHerdProduction} from './herd-production.mjs';
const SHEET='1GvK2GuvYJ0s_336NIiv_7SYUFh-0i4F26zRkZCsaSUc';
export const farmSources=Object.freeze({
 'Farm 2':{id:SHEET,tab:'Farm 2 Data',kind:'sheets',range:"'Farm 2 Data'!B1:M10000",headerRow:1,start:3},
 'Farm 4':{id:SHEET,tab:'Farm 4 Data',kind:'sheets',range:"'Farm 4 Data'!C1:N10000",headerRow:2,start:4},
 'Ryokusan':{id:'1Qy8krrzgrqKqtyJX4f3ewxix7mPpblLr',tab:'Cow_Data',kind:'xlsx',headerRow:1,start:3}
});
const fields=['cowId','barn','reproductionStatus','event','herd','birthDate','lastAI','lastDry','calvingDate','lactation','sourceDIM'];
const headers=['Cow ID','Barn','Reproduction Statis','Item','Herd','Birth Date','Last AI Date','Last Dry','Calving Date','Calving times','DIM'];
const excelHeaders={0:'Animal Number',1:'Group Name',3:'Lactation Number',4:'Days In Milk',5:'Calving Date',6:'Reproduction Status',8:'Last Insemination Date'};
const normalize=v=>String(v??'').trim().replace(/\s+/g,' ');
export function parseFarmRows(rows,config){
 const rawHeader=rows[config.headerRow-1]||[];
 const sensorOffset=config.kind==='sheets'&&normalize(rawHeader[0])==='Fulink Number'?1:0;
 const header=rawHeader.slice(sensorOffset);
 const expected=config.kind==='sheets'?Object.fromEntries(headers.map((h,i)=>[i,h])):excelHeaders;
 for(const [col,label] of Object.entries(expected))if(normalize(header[col])!==label)throw Error('FARM_LAYOUT_CHANGED');
 if(rows.length>=10000)throw Error('FARM_SOURCE_TOO_LARGE');
 const records=[];
 for(let i=config.start-1;i<rows.length;i++){
  const raw=rows[i]||[],row=raw.slice(sensorOffset),cowId=normalize(row[0]);if(!cowId)continue;
  if(cowId.startsWith('#'))throw Error('FARM_INVALID_COW_ID');
  const values=config.kind==='sheets'?row:[row[0],'',row[6],'',row[1],'',row[8],'',row[5],row[3],row[4]];
  records.push({sourceRow:i+1,fulinkNumber:sensorOffset?normalize(raw[0]):'',...Object.fromEntries(fields.map((key,j)=>[key,String(values[j]??'')]))});
 }
 return records;
}
function cellValue(cell){
 const value=cell.value;
 if(value==null)return '';
 if(value instanceof Date)return value.toISOString().slice(0,10);
 if(typeof value!=='object'){
  if(typeof value==='number'&&/^0+$/.test(cell.numFmt||''))return String(value).padStart(cell.numFmt.length,'0');
  return String(value);
 }
 if('formula' in value||'sharedFormula' in value){
  if(value.result===undefined)return '';
  if(value.result instanceof Date)return value.result.toISOString().slice(0,10);
  return typeof value.result==='object'?value.result.error||'':String(value.result);
 }
 return cell.text||value.error||'';
}
export async function parseFarmWorkbook(bytes,config){
 const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(bytes);
 const sheet=workbook.getWorksheet(config.tab);if(!sheet)throw Error('FARM_LAYOUT_CHANGED');
 if(sheet.rowCount>=10000)throw Error('FARM_SOURCE_TOO_LARGE');
 const rows=[];for(let n=1;n<=sheet.rowCount;n++)rows.push(Array.from({length:15},(_,i)=>cellValue(sheet.getRow(n).getCell(i+1))));
 return parseFarmRows(rows,config);
}
export class LiveFarms{
 constructor(source,{fetcher=fetch,now=Date.now,ttl=50000}={}){this.source=source;this.fetcher=fetcher;this.now=now;this.ttl=ttl;this.cache=new Map();this.pending=new Map()}
 async get(farm){
  const config=farmSources[farm];if(!config)throw Error('NOT_FOUND');
  await this.source.ensure();
  const cached=this.cache.get(farm);if(cached&&this.now()-cached.at<this.ttl)return cached.data;
  if(!this.pending.has(farm))this.pending.set(farm,this.read(farm,config).then(data=>{this.cache.set(farm,{data,at:this.now()});return data}).finally(()=>this.pending.delete(farm)));
  return this.pending.get(farm);
 }
 async exportHistory(farm){
  if(!['Farm 2','Farm 4'].includes(farm))return null;
  await this.source.ensure();
  const id='1GCuSSsJ68g2y2woQMaKrouaXHjHV5ssF-sZ_ILjBIFo';
  const read=async(range,expected)=>{
   const url='https://sheets.googleapis.com/v4/spreadsheets/'+id+'/values/'+encodeURIComponent(range)+'?valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS';
   const res=await this.fetcher(url,{headers:{Authorization:'Bearer '+this.source.drive.token(this.source.key)},signal:AbortSignal.timeout(20000),redirect:'error'});
   if(!res.ok)throw Error('FARM_SOURCE_UNAVAILABLE');
   const values=(await res.json()).values||[];
   if(!expected.every(([i,h])=>values[0]?.[i]===h)||values.length>=20000)throw Error('FARM_LAYOUT_CHANGED');
   return values.slice(1).filter(r=>r[0]===farm);
  };
  const [cow,herd]=await Promise.all([read("'Daily Milk'!A1:J20000",[[0,'Farm'],[1,'Date (YYYY-MM-DD)'],[2,'Cow ID'],[6,'Daily Milk Total (kg)'],[7,'Record Status']]),read("'Daily Herd Milk'!A:J",[[0,'Farm'],[1,'Date (YYYY-MM-DD)'],[6,'Daily herd production total (kg)'],[7,'Record status']])]);
  return {cow,herd};
 }
 async read(farm,config){
  let records,sourceUpdatedAt;
  if(config.kind==='sheets'){
   const url='https://sheets.googleapis.com/v4/spreadsheets/'+config.id+'/values/'+encodeURIComponent(config.range)+'?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS';
   const response=await this.fetcher(url,{headers:{Authorization:'Bearer '+this.source.drive.token(this.source.key)},signal:AbortSignal.timeout(20000),redirect:'error'});
   if(!response.ok){
    if(response.status===401){this.source.drive.tokens.delete(this.source.key);throw Error('REPORT_SOURCE_RECONNECT_REQUIRED')}
    if(response.status===403)throw Error('FARM_SHEETS_ACCESS_REQUIRED');
    if(response.status===429)throw Error('FARM_RATE_LIMITED');
    throw Error('FARM_SOURCE_UNAVAILABLE');
   }
   const data=await response.json();records=parseFarmRows(data.values||[],config);
  }else{
   const path='files/'+config.id+'?fields=id,mimeType,modifiedTime,version,size,trashed&supportsAllDrives=true';
   const before=await this.source.drive.json(path,this.source.key);
   if(before.trashed||before.mimeType!=='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')throw Error('FARM_LAYOUT_CHANGED');
   if(Number(before.size)>10*1024*1024)throw Error('FARM_SOURCE_TOO_LARGE');
   const bytes=await this.source.drive.request('files/'+config.id+'?alt=media&supportsAllDrives=true',this.source.key,10*1024*1024);
   records=await parseFarmWorkbook(bytes,config);
   const after=await this.source.drive.json(path,this.source.key);
   if(before.version!==after.version||!before.version||after.trashed)throw Error('FARM_SOURCE_CHANGED');
   sourceUpdatedAt=after.modifiedTime;
  }
  const [milk,herdProduction]=await Promise.all([readDailyMilk(farm,this.source,this.fetcher),readHerdProduction(farm,this.source,this.fetcher)]);
  if(milk?.status==='ready'){
   records=records.map(r=>{const id=String(r.cowId).trim(),value=Object.hasOwn(milk.byCow,id)?milk.byCow[id]:null;return value?{...r,...(value.average===undefined?value:{averageMilk:value.average})}:r});
   delete milk.byCow;
  }
  return {farm,records,milk,herdProduction,mode:config.kind==='sheets'?'live-sheets':'live-excel',retrievedAt:new Date(this.now()).toISOString(),sourceUpdatedAt,sourceTab:config.tab,sourceUrl:'https://docs.google.com/spreadsheets/d/'+config.id+'/edit',notes:config.kind==='xlsx'?'Excel values reflect the saved workbook. Formulas are not recalculated by the portal.':'Values are read from Google Sheets. Dates and DIM use source values.'};
 }
}

