import ExcelJS from 'exceljs';
import {farmExportRows,farmSummary} from './portal-access.mjs';
const styles={fill:{type:'pattern',pattern:'solid',fgColor:{argb:'FF183E35'}},font:{bold:true,color:{argb:'FFFFFFFF'}}};
export async function farmWorkbook(snapshot,history){
 const wb=new ExcelJS.Workbook();wb.creator='Wonder Milk';
 const table=(name,headers,rows,widths)=>{
  const sh=wb.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]});
  sh.columns=headers.map((header,i)=>({header,width:widths?.[i]||Math.min(Math.max(header.length+5,16),42)}));
  sh.addRows(rows);
  sh.getRow(1).eachCell(cell=>{cell.fill=styles.fill;cell.font=styles.font;cell.alignment={vertical:'middle',wrapText:true}});
  sh.getRow(1).height=32;
  if(rows.length)sh.autoFilter={from:{row:1,column:1},to:{row:rows.length+1,column:headers.length}};
  return sh;
 };
 const stats=farmSummary(snapshot.records,snapshot.farm,snapshot.retrievedAt);
 const p=snapshot.herdProduction,mean=p?.status==='ready'&&p.completeDays?p.kg/p.completeDays:null;
 const metric=[
 ['Farm',snapshot.farm],['Data retrieved',snapshot.retrievedAt],['Cow source rows',snapshot.records.length],
 ['Total milking cows',stats.milking],['Dry cows',stats.dry],['Pregnant cows',stats.pregnant],['Pregnant percentage',stats.percent],['Bred cows',stats.bred],['VWP cows (0–44 days)',stats.validCalving?stats.vwp:null],['Average DIM',stats.validDIM?Number(stats.average):null],
 ['Herd production period start',p?.start??null],['Herd production period end',p?.end??null],['Complete days',p?.completeDays??null],['Total milk for period (kg)',p?.kg??null],['Average daily farm production (kg/day)',mean==null?null:Number(mean.toFixed(2))],['Average per milking cow (kg/day)',mean!=null&&stats.milking?Number((mean/stats.milking).toFixed(2)):null],['Per-cow denominator','Current milking cow count'],['Later incomplete herd record',p?.latestPending??null],['Milk history',history?'Recorded values and review status; blanks are not zero.':'No linked daily history for this farm.']];
 table('Summary',['Metric','Value'],metric,[46,76]);
 const {rows}=farmExportRows(snapshot);
 table('Cow Records',["Farm","Cow ID","Fulink Number","Barn","Reproduction status","Event","Herd","Birth date","Last AI","Last dry","Calving date","Lactation","Source DIM","Milk shown (kg)","Milk basis","Milk date","7-day avg (kg/day)","7-day start","7-day end","Last full day (kg)","Full day date","Last single milking (kg)","Session","Session date","Source row"],rows,[16,12,18,19,28,32,22,15,15,15,15,13,14,19,37,15,21,15,15,21,15,24,14,15,14]);
 if(history){
  const select=(r,cols)=>cols.map(i=>r[i]??null);
  table('Daily Cow Milk',['Farm','Date','Cow ID','AM (kg)','PM (kg)','Other (kg)','Daily total (kg)','Record status','Notes'],history.cow.map(r=>select(r,[0,1,2,3,4,5,6,7,9])),[16,15,13,15,15,15,20,19,70]);
  table('Daily Herd Milk',['Farm','Date','APP AM (kg)','APP PM (kg)','Racha AM (kg)','Racha PM (kg)','Daily total (kg)','Record status','Notes'],history.herd.map(r=>select(r,[0,1,2,3,4,5,6,7,9])),[16,15,20,20,20,20,22,26,70]);
 }
 return Buffer.from(await wb.xlsx.writeBuffer());
}
