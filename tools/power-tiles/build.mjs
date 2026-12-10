import fs from 'node:fs';
import path from 'node:path';
import GeoJSONVT from 'geojson-vt';
import vtpbf from 'vt-pbf';
const OUT=process.argv[2]||'tiles-out';
const MAXZ=Number(process.argv[3]||9);
const CLASS_KV={'100-161':138,'220-287':230,'345':345,'500':500,'735 AND ABOVE':765,'DC':500,'UNDER 100':69,'SUB 100':69};
const lines=JSON.parse(fs.readFileSync('lines_raw.geojson'));
const subs=JSON.parse(fs.readFileSync('subs_raw.geojson'));
const plants=JSON.parse(fs.readFileSync('plants_full.geojson'));
let dropped=0;
const lf=[];
for(const f of lines.features){
  const p=f.properties||{}; if(!f.geometry) {dropped++;continue;}
  let kv=Number(p.VOLTAGE); let inferred=false;
  if(!(kv>0)){ kv=CLASS_KV[p.VOLT_CLASS]||0; inferred=true; }
  if(kv<69){dropped++;continue;}   // sub-69kV / unknown voltage: not drawn
  lf.push({type:'Feature',geometry:f.geometry,properties:{OBJECTID:p.OBJECTID,VOLTAGE:kv,VOLT_CLASS:p.VOLT_CLASS,TYPE:p.TYPE,STATUS:p.STATUS,SUB_1:p.SUB_1,SUB_2:p.SUB_2,OWNER:p.OWNER,INFERRED:inferred?1:0}});
}
const sf=[];
for(const f of subs.features){
  const p=f.properties||{}; const kv=Number(p.MAX_VOLT);
  if(!f.geometry||!(kv>=69)) continue;
  sf.push({type:'Feature',geometry:f.geometry,properties:{OBJECTID:p.OBJECTID,NAME:p.NAME,CITY:p.CITY,COUNTY:p.COUNTY,STATE:p.STATE,STATUS:p.STATUS,LINES:p.LINES,MAX_VOLT:kv,VOLTAGE:kv,voltageKV:kv}});
}
const pf=plants.features;
console.log('plants',pf.length);
console.log('lines kept',lf.length,'dropped',dropped,'subs kept',sf.length);
// min voltage shown per zoom
const lineMin=z=> z<=4?345 : z<=6?230 : z==7?138 : z==8?115 : 69;
const plantMin=z=> z<=3?300 : z==4?50 : z==5?10 : z==6?2 : 0;
const subMin=z=> z<=4?9999 : z==5?500 : z==6?345 : z==7?230 : z==8?138 : 69;
const opts={maxZoom:MAXZ,indexMaxZoom:MAXZ,indexMaxPoints:0,tolerance:3,extent:4096,buffer:64};
const li=new GeoJSONVT({type:'FeatureCollection',features:lf},opts);
const si=new GeoJSONVT({type:'FeatureCollection',features:sf},{...opts,tolerance:1});
const pi=new GeoJSONVT({type:'FeatureCollection',features:pf},{...opts,tolerance:1});
// US bbox incl AK, HI, PR
const BB=[-180,15,-60,72];
const lon2x=(l,z)=>Math.floor((l+180)/360*2**z);
const lat2y=(la,z)=>{const r=la*Math.PI/180;return Math.floor((1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*2**z)};
let total=0,n=0,maxsz=0;
for(let z=0;z<=MAXZ;z++){
  const x0=lon2x(BB[0],z),x1=lon2x(BB[2],z),y0=lat2y(BB[3],z),y1=lat2y(BB[1],z);
  let zb=0,zn=0;
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
    const layers={};
    const lt=li.getTile(z,x,y); if(lt){const ff=lt.features.filter(f=>f.tags.VOLTAGE>=lineMin(z)); if(ff.length) layers.transmission={...lt,features:ff};}
    const st=si.getTile(z,x,y); if(st){const ff=st.features.filter(f=>f.tags.MAX_VOLT>=subMin(z)); if(ff.length) layers.substations={...st,features:ff};}
    const pt=pi.getTile(z,x,y); if(pt){const ff=pt.features.filter(f=>(f.tags.capacityMW||0)>=plantMin(z)); if(ff.length) layers.plants={...pt,features:ff};}
    if(!Object.keys(layers).length) continue;
    const buf=vtpbf.fromGeojsonVt(layers,{version:2});
    const dir=path.join(OUT,String(z),String(x)); fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,y+'.pbf'),buf);
    zb+=buf.length;zn++;maxsz=Math.max(maxsz,buf.length);
  }
  console.log('z'+z,zn,'tiles',(zb/1e6).toFixed(2)+'MB'); total+=zb;n+=zn;
}
console.log('total',n,'tiles',(total/1e6).toFixed(1)+'MB','largest tile',(maxsz/1e3).toFixed(0)+'KB');
