// Build data/catalog.json from outputs/catalog-export/final-inventory-with-categories.csv
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCsv } from '../server/lib/csv.js';

const REQUIRED = ['Item Name','SKU','Brand','Sub-brand / Product line','Level 3','Level 4','Data: category field','Spec','Unit','MRP','Customer price','Active','Note','Tags'];
export function slug(s){return String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/[^\w]+/g,'-').replace(/^-+|-+$/g,'');}
const tail=v=>/unclassified|manual review|review required/i.test(v||'')?1:0;
function num(v){ if(v===''||v==null) return null; const n=Number(String(v).replace(/[₹$,\s]|\/-$/g,'')); return Number.isFinite(n)?n:NaN; }

export function buildCatalogFromInventory(csvText,{previous=null,today=new Date().toISOString().slice(0,10)}={}){
  const table=parseCsv(String(csvText||''));
  while(table.length && table[table.length-1].every(c=>!String(c).trim())) table.pop();
  const header=(table[0]||[]).map(h=>String(h).trim());
  for(const col of REQUIRED){ if(!header.includes(col)) throw new Error(`Missing column: ${col}`); }
  const idx=new Map(header.map((h,i)=>[h,i]));
  const attrCols=header.filter(h=>h.startsWith('Attr: ')).map(h=>({header:h,key:h.slice(6).trim(),idx:idx.get(h)}));
  const errors=[]; const seen=new Map(); const rows=[];
  for(let r=1;r<table.length;r++){
    const line=r+1; const cells=table[r]; const get=c=>String(cells[idx.get(c)]??'').trim();
    const sku=get('SKU'); const label=sku?`Line ${line} (${sku})`:`Line ${line}`;
    for(const f of ['Item Name','SKU','Brand','Sub-brand / Product line','Level 3','Level 4']){
      if(!get(f)) errors.push(`${label}: ${f} is empty`);
    }
    if(sku){ if(seen.has(sku)) errors.push(`${label}: duplicate SKU (first seen ${seen.get(sku)})`); else seen.set(sku,label); }
    const priceRaw=get('Customer price'); const price=priceRaw===''?null:num(priceRaw);
    if(priceRaw!=='' && (!Number.isFinite(price)||price<=0)) errors.push(`${label}: Customer price must be empty or a number > 0`);
    const mrpRaw=get('MRP'); const mrp=mrpRaw===''?null:num(mrpRaw);
    if(mrpRaw!=='' && !Number.isFinite(mrp)) errors.push(`${label}: MRP must be empty or a number`);
    rows.push({cells,get,price,mrp,sku});
  }
  if(errors.length){ const e=new Error(errors.join('\n')); e.errors=errors; throw e; }

  const brandCounts=new Map(), subCounts=new Map();
  for(const r of rows){
    const brand=r.get('Brand'), l0=r.get('Sub-brand / Product line');
    brandCounts.set(brand,(brandCounts.get(brand)||0)+1);
    const k=brand+'\0'+l0; subCounts.set(k,(subCounts.get(k)||0)+1);
  }
  const brandNames=[...brandCounts.keys()].sort((a,b)=>{
    const au=a==='Unbranded', bu=b==='Unbranded'; if(au!==bu) return au?1:-1;
    return (brandCounts.get(b)-brandCounts.get(a)) || a.localeCompare(b);
  });
  const prevBrands=new Map((previous?.brands||[]).map(b=>[b.id,b]));
  const brands=brandNames.map((name,i)=>{const id=slug(name); return {id,name,logoUrl:prevBrands.get(id)?.logoUrl??null,sortOrder:i,active:true};});
  const brandIdByName=new Map(brands.map(b=>[b.name,b.id]));
  const subMap=new Map(); // brand\0l0 -> record meta
  for(const [k,count] of subCounts){ const [brand,l0]=k.split('\0'); const brandId=brandIdByName.get(brand);
    const id=`${brandId}--${slug(l0)}`; subMap.set(k,{id,brandId,name:l0,count}); }
  const subBrands=[];
  for(const brand of brands){
    const subs=[...subMap.values()].filter(s=>s.brandId===brand.id).sort((a,b)=>{
      const ao=a.name==='Other Electrical Item', bo=b.name==='Other Electrical Item'; if(ao!==bo) return ao?1:-1;
      return (b.count-a.count)||a.name.localeCompare(b.name);
    });
    subs.forEach((s,i)=>subBrands.push({id:s.id,brandId:s.brandId,name:s.name,sortOrder:i,active:true,tierDiscounts:{}}));
  }
  const subByKey=new Map([...subMap.entries()].map(([k,s])=>[k,s.id]));
  const brandOrder=new Map(brands.map(b=>[b.id,b.sortOrder]));
  const subOrder=new Map(subBrands.map(s=>[s.id,s.sortOrder]));
  const products=rows.map(r=>{
    const brand=r.get('Brand'), l0=r.get('Sub-brand / Product line'), l1=r.get('Level 3'), l2=r.get('Level 4');
    const subBrandId=subByKey.get(brand+'\0'+l0);
    const attributes={brand,l0,l1,l2};
    for(const a of attrCols){ const v=String(r.cells[a.idx]??'').trim(); if(v) attributes[a.key]=v; }
    return {id:slug(r.sku),sku:r.sku,subBrandId,category:r.get('Data: category field')||l0,name:r.get('Item Name'),spec:r.get('Spec')||null,unit:r.get('Unit')||null,mrp:r.mrp,imageUrl:null,note:r.get('Note')||null,tags:r.get('Tags').split(';').map(t=>t.trim()).filter(Boolean),attributes,active:r.get('Active').toLowerCase()==='true',prices:r.price?[{tier:'customer',amount:r.price,effectiveFrom:today}]:[]};
  });
  products.sort((a,b)=>{
    return (brandOrder.get(a.subBrandId.split('--')[0])??999)-(brandOrder.get(b.subBrandId.split('--')[0])??999)
      || ((subOrder.get(a.subBrandId)??999)-(subOrder.get(b.subBrandId)??999))
      || (tail(a.attributes.l1)-tail(b.attributes.l1)) || a.attributes.l1.localeCompare(b.attributes.l1)
      || (tail(a.attributes.l2)-tail(b.attributes.l2)) || a.attributes.l2.localeCompare(b.attributes.l2)
      || a.name.localeCompare(b.name);
  });
  // brandOrder above via prefix is wrong if brand id contains --? slug ids don't contain -- (single dashes). Safer: recompute via sub map
  // Actually subBrandId = brandId--slug, prefix before -- is brandId only if brandId has no -- (it won't). Acceptable but recompute properly:
  const brandIdOfSub=new Map(subBrands.map(s=>[s.id,s.brandId]));
  products.sort((a,b)=>{
    return (brandOrder.get(brandIdOfSub.get(a.subBrandId))??999)-(brandOrder.get(brandIdOfSub.get(b.subBrandId))??999)
      || ((subOrder.get(a.subBrandId)??999)-(subOrder.get(b.subBrandId)??999))
      || (tail(a.attributes.l1)-tail(b.attributes.l1)) || a.attributes.l1.localeCompare(b.attributes.l1)
      || (tail(a.attributes.l2)-tail(b.attributes.l2)) || a.attributes.l2.localeCompare(b.attributes.l2)
      || a.name.localeCompare(b.name);
  });
  return {schemaVersion:3,dataRevision:(previous?.dataRevision??0)+1,currency:'INR',updatedAt:today,tierDiscounts:previous?.tierDiscounts??{retailer:5,distributor:10,premium:12},brands,subBrands,products};
}

function parseArgs(argv){
  const opts={csv:'outputs/catalog-export/final-inventory-with-categories.csv',out:'data/catalog.json',previous:'data/catalog.json',date:new Date().toISOString().slice(0,10)};
  let positional=[];
  for(let i=0;i<argv.length;i++){ const a=argv[i];
    if(a==='--out') opts.out=argv[++i];
    else if(a==='--previous') opts.previous=argv[++i];
    else if(a==='--date') opts.date=argv[++i];
    else positional.push(a);
  }
  if(positional[0]) opts.csv=positional[0];
  return opts;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const opts=parseArgs(process.argv.slice(2));
  try{
    const csvText=fs.readFileSync(opts.csv,'utf8');
    let previous=null;
    if(opts.previous && fs.existsSync(opts.previous)){ try{previous=JSON.parse(fs.readFileSync(opts.previous,'utf8'));}catch{} }
    const doc=buildCatalogFromInventory(csvText,{previous,today:opts.date});
    fs.mkdirSync(path.dirname(opts.out)||'.',{recursive:true});
    fs.writeFileSync(opts.out,JSON.stringify(doc,null,2)+'\n');
    const priced=doc.products.filter(p=>p.prices.length).length;
    const hidden=doc.products.filter(p=>!p.active).length;
    console.log(`${doc.products.length} products (${priced} priced, ${hidden} hidden), ${doc.brands.length} brands, ${doc.subBrands.length} product lines. Wrote ${opts.out}.`);
  }catch(e){
    if(e.errors) console.error(e.errors.join('\n')); else console.error(e.message);
    process.exit(1);
  }
}
