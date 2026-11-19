
export function reportsForCode(catalog,code){
 if(typeof code!=='string'||!code||!catalog||!Array.isArray(catalog.reports))return [];
 return catalog.reports.filter(r=>r.code===code&&typeof r.title==='string'&&r.title.toUpperCase().split(/[-_\s]+/).includes(code)&&typeof r.url==='string'&&/^https:\/\/drive\.google\.com\/file\/d\/[A-Za-z0-9_-]+\/view(?:\?usp=drivesdk)?$/.test(r.url)).map(({id,title,labId,url})=>({id,title,labId,url}));
}
