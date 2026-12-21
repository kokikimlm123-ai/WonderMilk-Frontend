
const status=document.querySelector('#status'),signin=document.querySelector('#signin');
signin.onclick=()=>{location.href='/api/auth/google'};
let sessionEnded=false;
function requireSignIn(){sessionEnded=true;document.querySelector('#dashboard').hidden=true;document.querySelector('#dashboard-content').replaceChildren();document.querySelector('#account-type').textContent='';document.querySelector('#login').hidden=false;status.textContent='Your session ended. Please sign in again to view your farm and lab data.';signin.hidden=false;}
const element=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node};
function farmSummary(records){
 const cows=records.filter(r=>/^(milking|dry) cow$/i.test(String(r.herd||'').trim()));
 const milking=cows.filter(r=>/^milking cow$/i.test(String(r.herd).trim()));
 const pregnant=cows.filter(r=>/^(?:\d+(?:\.\d+)?\s+(?:days?|months?)\s+)?pregnant$/i.test(String(r.reproductionStatus||'').trim())).length;
 const bred=cows.filter(r=>/^(?:\d+(?:\.\d+)?\s+days?\s+)?(?:bred|breded|breeded)$/i.test(String(r.reproductionStatus||'').trim())).length;
 const dims=milking.map(r=>String(r.sourceDIM??'').trim()).filter(v=>/^\d+(?:\.\d+)?$/.test(v)).map(Number).filter(Number.isFinite);
 return {total:cows.length,pregnant,bred,milking:milking.length,validDIM:dims.length,percent:cows.length?(pregnant/cows.length*100).toFixed(1)+'%':'—',average:dims.length?(dims.reduce((a,b)=>a+b,0)/dims.length).toFixed(1):'—'};
}
async function loadFarms(profile){
 const section=element('section');section.className='card farm-panel';section.id='farm-data';
 section.append(element('h2',profile.role==='management'?'Farm data':'Your farm data'));
 const note=element('p',profile.role==='management'?'All connected farm sources are available to your management account.':'Only farms assigned to your account are shown.');section.append(note);
 document.querySelector('#dashboard-content').append(section);
 try{
  const response=await fetch('/api/farms',{cache:'no-store'});if(response.status===401){requireSignIn();return;}if(!response.ok)throw Error();
  const {farms}=await response.json();
  if(!farms.length){note.textContent='No assigned farm source is connected yet.';return;}
  const label=element('label','Select farm'),select=element('select');select.id='farm-selector';label.htmlFor=select.id;
  for(const farm of farms){const option=element('option',farm);option.value=farm;select.append(option)}
  section.append(label,select);
  const download=element('a','Download farm data (CSV)');download.className='pill';section.append(download);const refreshFarm=element('button','Refresh farm data');refreshFarm.className='farm-refresh';section.append(refreshFarm);
  const source=element('p'),searchLabel=element('label','Search cow ID'),search=element('input');search.type='search';search.id='cow-search';searchLabel.htmlFor=search.id;
  const summary=element('div');summary.className='farm-summary';summary.setAttribute('aria-label','Selected farm summary');summary.hidden=true;
  section.append(summary,source,searchLabel,search);const count=element('p');section.append(count);
  const wrap=element('div');wrap.className='table-wrap';const table=element('table'),head=element('thead'),header=element('tr'),body=element('tbody');
  for(const title of ['Cow ID','Herd','Reproduction status','Calving date (source)','Lactation (source)','DIM (source)']){const th=element('th',title);th.scope='col';header.append(th)}
  head.append(header);table.append(head,body);wrap.append(table);section.append(wrap);
  let records=[],requestVersion=0,farmTimer=null,farmStopped=false;
  function scheduleFarm(){clearTimeout(farmTimer);if(!farmStopped&&!sessionEnded)farmTimer=setTimeout(()=>{if(document.hidden)scheduleFarm();else update(false)},60000)}
  function drawSummary(){
   const stats=farmSummary(records);summary.replaceChildren();summary.hidden=false;
   const cards=[['Pregnant cows',stats.percent,stats.pregnant+' of '+stats.total+' milking + dry cows; excludes heifers'],['Average days in milk',stats.average+' days','Based on '+stats.validDIM+' of '+stats.milking+' milking cows with valid DIM'],['Total bred cows',String(stats.bred),'Current Bred status; excludes pregnant cows and heifers']];
   for(const [label,value,detail] of cards){const card=element('div');card.className='farm-metric';card.append(element('span',label),element('strong',value),element('small',detail));summary.append(card)}
  }
  function draw(){body.replaceChildren();const filtered=records.filter(r=>String(r.cowId??'').toLowerCase().includes(search.value.toLowerCase()));count.textContent=search.value?filtered.length+' of '+records.length+' source rows match your search':records.length+' source rows';
   for(const record of filtered){const tr=element('tr');for(const key of ['cowId','herd','reproductionStatus','calvingDate','lactation','sourceDIM'])tr.append(element('td',record[key]||'—'));body.append(tr)}
  }
  async function update(resetSearch=true){clearTimeout(farmTimer);const version=++requestVersion;const selectedFarm=select.value;refreshFarm.disabled=true;summary.hidden=true;summary.replaceChildren();records=[];if(resetSearch)search.value='';body.replaceChildren();count.textContent='';search.disabled=true;source.textContent='Loading farm records…';download.hidden=true;
   try{const result=await fetch('/api/farm-data?farm='+encodeURIComponent(selectedFarm),{cache:'no-store'});if(result.status===401){requireSignIn();return;}if(!result.ok){const failure=await result.json();throw Error(failure.error)}const data=await result.json();if(version!==requestVersion)return;
    records=data.records;source.textContent=data.farm+' · '+(data.mode==='live-sheets'?'Live Google Sheets':data.mode==='live-excel'?'Live Excel on Drive':'Saved snapshot')+' · Last checked '+new Date(data.retrievedAt).toLocaleString()+(data.mode?' · Checks every minute while this page is visible.':'')+(data.sourceUpdatedAt?' Source file updated '+new Date(data.sourceUpdatedAt).toLocaleString()+'.':'')+(data.notes?' '+data.notes:'');
    download.href='/api/farm-data.csv?farm='+encodeURIComponent(select.value);download.hidden=false;search.disabled=false;drawSummary();draw();
   }catch(error){if(version===requestVersion){records=[];body.replaceChildren();count.textContent='';download.hidden=true;const messages={FARM_LAYOUT_CHANGED:'The source columns changed. Please contact management.',FARM_SHEETS_ACCESS_REQUIRED:'Google Sheets access is unavailable. Please contact management.',REPORT_SOURCE_REQUIRED:'Management needs to connect the data source.',REPORT_SOURCE_RECONNECT_REQUIRED:'Management needs to reconnect the data source.'};source.textContent=messages[error.message]||'Unable to refresh this farm. No old data is shown. Please try Refresh farm data.'}}finally{if(version===requestVersion){refreshFarm.disabled=false;scheduleFarm()}}
  }
  search.oninput=draw;select.onchange=()=>update(true);refreshFarm.onclick=()=>update(false);window.addEventListener('pagehide',()=>{farmStopped=true;clearTimeout(farmTimer)},{once:true});await update();
 }catch{note.textContent='Unable to load your assigned farms.'}
}
(async()=>{
 try{
  const response=await fetch('/api/me',{cache:'no-store'});
  if(response.status===401){
   const config=await(await fetch('/api/config')).json();
   status.textContent=new URLSearchParams(location.search).get('login')==='failed'?'Sign-in failed or this account is not approved.':config.googleEnabled?'Use your approved Google account.':'Google sign-in configuration is required.';
   signin.hidden=!config.googleEnabled;return;
  }
  if(response.status===401){requireSignIn();return;}if(!response.ok)throw Error();
  const profile=await response.json();
  const roles={management:['Management','Management dashboard','View and download all connected farm and laboratory data.'],client_a:['Client A','Your farm & lab data','Your assigned farms and laboratory reports.'],client_b:['Client B','Your lab reports','Laboratory reports assigned to your customer code.']};
  const role=roles[profile.role];if(!role)throw Error();
  document.querySelector('#login').hidden=true;document.querySelector('#dashboard').hidden=false;
  document.querySelector('#account-type').textContent=role[0];document.querySelector('#dashboard-title').textContent=role[1];document.querySelector('#dashboard-description').textContent=role[2];
  document.querySelector('#farm-nav').hidden=!profile.canViewFarms;
  await loadLabReports(profile);
  if(!sessionEnded&&profile.canViewFarms)await loadFarms(profile);
 }catch{status.textContent='Account access is unavailable. Please contact management.'}
})();
const SAMPLE_TYPE_RULES=[
 ['Corn Silage + Brewers Grain Mix',t=>/\b(?:CS|CORN SILAGE)\s*\d+(?:\.\d+)?\s*%?(?:\s|[+&])*\s*(?:CBG|BREW(?:S|ERS)?(?:\s+GRAINS?)?)\s*\d/.test(t)||(/\b(?:CS|CORN SILAGE)\b/.test(t)&&/\b(?:CBG|BREWERS?\s+GRAINS?)\b/.test(t)&&/\bMIX\b/.test(t))],
 ['Corn Gluten Feed',t=>/\b(?:CGF|CORN GLUTEN FEED)\b/.test(t)],
 ['Corn Gluten Meal',t=>/\b(?:CGM|CORN GLUTEN MEAL)\b/.test(t)],
 ['Pangola Hay',t=>/\b(?:PGH|PANGOLA[R]?\s+HAY)\b/.test(t)],
 ['Wheaten Hay',t=>/\b(?:WHT|WHEAT(?:EN)?\s+HAY)\b/.test(t)],
 ['Wheat Bran Pellets',t=>/\b(?:WBP|WHEAT\s+BRAN[D]?\s+PELLETS?)\b/.test(t)],
 ['Wheat Pollard',t=>/\b(?:WPL|WHEAT\s+(?:BRAN[D]?\s+)?POLLARD)\b/.test(t)],
 ['Alfalfa Hay',t=>/\b(?:ALFH|ALFALFA\s+HAY)\b/.test(t)],
 ['Straw',t=>/\b(?:STW|STRAW)\b/.test(t)],
 ['Corn Flour',t=>/\b(?:CNFL|CORN FLOUR)\b/.test(t)],
 ['Corn Flakes',t=>/\b(?:CNF|CORN FLAKES)\b/.test(t)],
 ['Corn Plant / Fresh Corn',t=>/\b(?:CPL|CP\d{2,3}|CORN PLANT|FRESH CORN)\b/.test(t)],
 ['Total Mixed Ration (TMR)',t=>/\b(?:TMR|TOTAL MIXED RATION)\b/.test(t)],
 ['Brewers Grain',t=>/\b(?:CBG|BREWERS?\s+GRAINS?)\b/.test(t)],
 ['Soybean Meal',t=>/\b(?:SBM|SOY\s*BEAN\s+MEALS?)\b/.test(t)],
 ['Soybean Hulls',t=>/\b(?:SBH|SOY\s*BEAN\s+HULLS?)\b/.test(t)],
 ['DDGS',t=>/\bDDGS\b/.test(t)],
 ['Corn Grain',t=>/\b(?:CORN GRAIN|SHELLED CORN)\b/.test(t)],
 ['Corn Silage',t=>/\b(?:CS|CORN SILAGE)\b/.test(t)]
];
function kindIsType(label){return label==='Samples by type';}
function reportType(title,id){
 // This source PDF is marked CANCEL and its feed type and sample description disagree.
 if(id==='37177023')return 'Needs review';
 const body=title.replace(/^\d{6}-[A-Z]{2,3}-[^-]*-/,'').replace(/[-_]+/g,' ').replace(/\s+/g,' ');
 return SAMPLE_TYPE_RULES.find(([,match])=>match(body))?.[0];
}
const REPORT_COUNTRIES={
 TH:'Thailand',TA:'Thailand',THA:'Thailand',
 ID:'Indonesia',IDN:'Indonesia',KH:'Cambodia',KHM:'Cambodia',
 MY:'Malaysia',MYS:'Malaysia',MM:'Myanmar',MMR:'Myanmar',
 VN:'Vietnam',VNM:'Vietnam',LA:'Laos',LAO:'Laos',
 SG:'Singapore',SGP:'Singapore',CN:'China',CHN:'China',US:'United States',USA:'United States'
};
function reportId(report){
 return /^\d{8}$/.test(String(report.labId??''))?String(report.labId):String(report.title||'').match(/\b\d{8}\b/)?.[0];
}
function labSummary(reports){
 const samples=new Map();let missingId=0;
 for(const report of reports){
  const title=String(report.title||'').toUpperCase();
  const id=reportId(report);
  if(!id){missingId++;continue}
  if(!samples.has(id))samples.set(id,{groups:new Set(),types:new Set()});
  const sample=samples.get(id),parts=title.split('-');
  if(/^\d{6}$/.test(parts[0])){
   const group=parts[2]==='GOV'&&REPORT_COUNTRIES[parts[1]]==='Thailand'?'Government of Thailand':REPORT_COUNTRIES[parts[1]];
   if(group)sample.groups.add(group);
  }else if(id==='37177018'){
   // This legacy filename omits its country; the archived original is coded TH-WM.
   sample.groups.add('Thailand');
  }
  const type=reportType(title,id);
  if(type)sample.types.add(type);
 }
 const groups=Object.fromEntries(['Thailand','Government of Thailand','Malaysia','Indonesia',...[...new Set(Object.values(REPORT_COUNTRIES))].filter(name=>!['Thailand','Malaysia','Indonesia'].includes(name)).sort(),'Unclassified'].map(name=>[name,0]));
 const preferredTypes=['Corn Silage','Corn Plant / Fresh Corn','Total Mixed Ration (TMR)','Brewers Grain','Straw','Pangola Hay'];
 const types=Object.fromEntries([...new Set([...preferredTypes,...SAMPLE_TYPE_RULES.map(([name])=>name),'Needs review'])].map(name=>[name,0]));
 for(const sample of samples.values()){
  sample.group=sample.groups.size===1?[...sample.groups][0]:'Unclassified';
  sample.type=sample.types.size===1?[...sample.types][0]:'Needs review';
  groups[sample.group]++;
  types[sample.type]++;
 }
 return {total:samples.size,files:reports.length,missingId,groups,types,samples,unclassifiedTypes:types['Needs review']};
}
async function loadLabReports(profile){
 const section=document.createElement('section');section.className='card lab-panel';section.id='lab-reports';
 const heading=document.createElement('h2');heading.textContent='Laboratory reports';section.append(element('div','YOUR REPORT LIBRARY'),heading);section.firstChild.className='eyebrow';
 const sampleSummary=element('div');sampleSummary.className='lab-summary';sampleSummary.hidden=true;section.append(sampleSummary);
 const message=document.createElement('p');message.className='report-status';message.textContent='Loading your report library…';message.setAttribute('role','status');section.append(message);
 const connect=document.createElement('button');connect.textContent=profile.centralReports?'Connect report source':'Connect Google Drive';connect.hidden=true;
 connect.onclick=()=>{location.href=profile.centralReports?'/api/auth/google?source=1':'/api/auth/google?drive=1'};section.append(connect);
 const consent=document.createElement('p');consent.className='note';consent.hidden=true;
 consent.textContent='Google will request permission to read and download files you can access in Drive. This portal uses the approved lab folder and your assigned report code only. No Drive files are changed.';if(profile.centralReports)consent.textContent='Management connects the approved lab folder once. The portal delivers reports only to approved accounts using their assigned customer code. The connection is encrypted on this PC and renewed automatically when possible.';section.append(consent);
 const refresh=document.createElement('button');refresh.textContent='Refresh reports';const toolbar=element('div');toolbar.className='report-toolbar';section.append(toolbar);toolbar.append(refresh);
 const search=document.createElement('input');search.type='search';search.placeholder='Search Lab ID or filename';search.setAttribute('aria-label','Search lab reports');toolbar.prepend(search);
 const resultCount=element('p');resultCount.className='result-count';resultCount.setAttribute('aria-live','polite');section.append(resultCount);const list=document.createElement('ul');list.className='report-grid';section.append(list);document.querySelector('#dashboard-content').append(section);
 const clearCategory=element('button','Show all reports');clearCategory.type='button';clearCategory.hidden=true;toolbar.append(clearCategory);
 const more=element('button','See more');more.type='button';more.hidden=true;list.id='lab-report-list';more.setAttribute('aria-controls',list.id);more.setAttribute('aria-expanded','false');section.append(more);
 let reports=[],busy=false,timer=null,stopped=false,expanded=false,selectedCategory=null;
 function drawSampleSummary(){
  sampleSummary.replaceChildren();sampleSummary.hidden=false;const summary=labSummary(reports);
  for(const [label,counts] of [['Samples by country',summary.groups],['Samples by type',summary.types]]){
   sampleSummary.append(element('h3',label));const row=element('div');row.className='lab-summary-row';
   for(const [name,value] of Object.entries(counts)){const kind=kindIsType(label)?'type':'group';if(!value&&!(kind==='group'&&['Cambodia','Unclassified'].includes(name)))continue;const card=element('button');card.type='button';card.className='farm-metric sample-category';card.setAttribute('aria-label',name+': '+value+' samples — show original reports');card.setAttribute('aria-pressed',String(selectedCategory?.kind===kind&&selectedCategory?.name===name));card.append(element('span',name),element('strong',String(value)),element('small','samples · View files'));card.onclick=()=>{selectedCategory={kind,name};search.value='';expanded=false;drawSampleSummary();draw();resultCount.scrollIntoView({block:'center',behavior:'smooth'})};row.append(card)}
   sampleSummary.append(row);
  }
  const note=element('p',summary.total+' unique samples across '+summary.files+' report files. Counted once per Lab ID across your full report library. Thailand government reports are shown separately. '+summary.unclassifiedTypes+' samples need type or report review.'+(summary.missingId?' '+summary.missingId+' files without a Lab ID are not counted.':''));note.className='sample-summary-note';sampleSummary.append(note);
 }
 function draw(){
  list.replaceChildren();const summary=labSummary(reports);clearCategory.hidden=!selectedCategory;
  const filtered=reports.filter(r=>{const sample=summary.samples.get(reportId(r));return (!selectedCategory||sample?.[selectedCategory.kind]===selectedCategory.name)&&(r.title+' '+r.labId).toLowerCase().includes(search.value.toLowerCase().trim())});
  resultCount.textContent=search.value.trim()?filtered.length+' of '+reports.length+' reports match your search':reports.length+' reports available';
  if(selectedCategory)resultCount.textContent=selectedCategory.name+' · '+filtered.length+' original report files'+(search.value.trim()?' match your search':'');
  const visible=expanded?filtered:filtered.slice(0,4);
  more.hidden=filtered.length<=4;more.textContent=expanded?'See less':'See more';more.setAttribute('aria-expanded',String(expanded));
  if(filtered.length>4)resultCount.textContent+=' · Showing '+visible.length+' of '+filtered.length;
  for(const report of visible){
   const li=element('li');li.className='report-card';
   const top=element('div');top.className='report-card-top';
   const icon=element('span','PDF');icon.className='pdf-icon';const tag=element('span','LABORATORY');tag.className='report-tag';top.append(icon,tag);li.append(top);
   li.append(element('h3',report.labId?'Lab report '+report.labId:'Laboratory report'));
   const filename=element('p',report.title);filename.className='report-filename';li.append(filename);
   const actions=element('div');actions.className='report-actions';
   if(report.canDownload===false){actions.append(element('span','Download restricted by the source'))}
   else{
    const link=element('a','View report ↗');link.href=report.url;link.target='_blank';link.rel='noopener noreferrer';link.setAttribute('aria-label','View '+report.title+' (opens in a new tab)');link.className='view-report';actions.append(link);
    if(report.url.startsWith('/api/lab-reports/')){const download=element('a','Download PDF ↓');download.href=report.url+'?download=1';download.setAttribute('aria-label','Download '+report.title);actions.append(download)}
   }
   li.append(actions);list.append(li);
  }
  if(!filtered.length){const li=element('li');li.className='report-empty';li.append(element('h3',reports.length?'No matching reports':'No reports available yet'),element('p',reports.length?'Try a different lab ID or filename.':'Reports assigned to your customer code will appear here.'));list.append(li)}
 }
 function schedule(){timer=setTimeout(()=>{if(document.hidden)schedule();else update()},60000)}
 async function update(){
  if(busy||stopped||sessionEnded)return;clearTimeout(timer);busy=true;refresh.disabled=true;
  try{
   const response=await fetch('/api/lab-reports',{cache:'no-store'});const data=await response.json();
   if(response.status===401){stopped=true;requireSignIn();return;}
   if(!response.ok){
    reports=[];list.replaceChildren();resultCount.textContent='';more.hidden=true;sampleSummary.hidden=true;sampleSummary.replaceChildren();
    const error=data.error;
    const sourceError=['REPORT_SOURCE_REQUIRED','REPORT_SOURCE_RECONNECT_REQUIRED'].includes(error);
    const reconnect=sourceError?profile.role==='management':['DRIVE_RECONNECT_REQUIRED','SIGN_IN_REQUIRED'].includes(error);
    connect.hidden=!reconnect;consent.hidden=!reconnect;
    const messages={DRIVE_RECONNECT_REQUIRED:'Connect Google Drive to load current lab reports.',SIGN_IN_REQUIRED:'Your session ended. Please sign in again.',DRIVE_ACCESS_OR_API_REQUIRED:'Drive access is unavailable. Check folder access and enable Google Drive API in the portal project.',REPORT_NOT_FOUND:'The lab folder or report is not available to this Google account.',DRIVE_RATE_LIMITED:'Google Drive is busy. Try again shortly.'};
    if(sourceError)messages[error]=profile.role==='management'?'Connect the report source to make approved lab reports available to customers.':'The laboratory report connection needs management attention. Please try Refresh reports later.';
    message.textContent=messages[error]||'Reports could not be refreshed. No cached results are shown.';
    if(reconnect)stopped=true;
    return;
   }
   reports=data.reports;drawSampleSummary();connect.hidden=true;consent.hidden=true;heading.textContent=data.code==='*'?'All lab reports':data.code+' · Lab reports';
   message.textContent=reports.length+' report(s) · '+(data.mode==='live'?'Live Drive · Checks every minute while this page is visible. ':'Saved catalog · ')+ 'Last checked '+new Date(data.retrievedAt).toLocaleString();
   draw();
  }catch{reports=[];list.replaceChildren();resultCount.textContent='';more.hidden=true;sampleSummary.hidden=true;sampleSummary.replaceChildren();message.textContent='Could not reach the server. Please try Refresh reports.'}
  finally{busy=false;refresh.disabled=false;if(!stopped)schedule()}
 }
 clearCategory.onclick=()=>{selectedCategory=null;expanded=false;search.value='';drawSampleSummary();draw()};
 more.onclick=()=>{expanded=!expanded;draw()};
 search.oninput=()=>{expanded=false;draw()};refresh.onclick=()=>{stopped=false;update()};
 window.addEventListener('pagehide',()=>{stopped=true;clearTimeout(timer)},{once:true});
 await update();
}
