import json,urllib.request,urllib.parse,concurrent.futures as cf,time
B='https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/Power_Plants_in_the_US/FeatureServer/0/query'
def get(off):
    q=dict(where='1=1',outFields='*',f='geojson',outSR=4326,resultOffset=off,resultRecordCount=2000,orderByFields='OBJECTID ASC',geometryPrecision=4)
    for a in range(4):
        try: return json.load(urllib.request.urlopen(B+'?'+urllib.parse.urlencode(q),timeout=90))['features']
        except Exception as e: time.sleep(2*(a+1)); err=e
    raise err
with cf.ThreadPoolExecutor(5) as ex: pages=list(ex.map(get,range(0,15000,2000)))
fs=[f for p in pages for f in p]
M={'solar':'Solar','wind':'Wind','nuclear':'Nuclear','natural gas':'Natural Gas','hydroelectric':'Hydro','pumped storage':'Hydro','coal':'Coal','batteries':'Storage','petroleum':'Oil','biomass':'Biomass','geothermal':'Geothermal','other':'Other'}
def r(x):
    try: x=float(x)
    except: return 0
    return round(x,2)
out=[];seen=set()
from collections import Counter
c=Counter()
for f in fs:
    p=f['properties']; g=f.get('geometry')
    if not g or p['OBJECTID'] in seen: continue
    seen.add(p['OBJECTID'])
    prim=str(p.get('PrimSource') or '').lower().strip()
    t=M.get(prim,'Other'); cap=r(p.get('Total_MW')) or r(p.get('Install_MW'))
    c[t]+=1
    props={'id':p['OBJECTID'],'name':p.get('Plant_Name') or 'Unknown Plant','Plant_Name':p.get('Plant_Name'),'capacityMW':cap,'plantType':t,
      'state':p.get('State') or '','status':'Operating','City':p.get('City'),'County':p.get('County'),'Primsource':p.get('PrimSource'),'Tech':p.get('tech_desc'),
      'Utility':p.get('Utility_Na'),'Zip':p.get('Zip'),'Street':p.get('Street_Add'),'Nameplate':r(p.get('Install_MW')) or None,'Maximum_output_MW':cap,
      'Bat_MW':r(p.get('Bat_MW')),'Bio_MW':r(p.get('Bio_MW')),'Coal_MW':r(p.get('Coal_MW')),'Geo_MW':r(p.get('Geo_MW')),'Hydro_MW':r(p.get('Hydro_MW')),'Ng_MW':r(p.get('NG_MW')),'Nuc_MW':r(p.get('Nuclear_MW')),'Pet_MW':r(p.get('Crude_MW')),'Ps_MW':r(p.get('HydroPS_MW')),'Sol_MW':r(p.get('Solar_MW')),'Wnd_MW':r(p.get('Wind_MW')),'Oth_MW':r(p.get('Other_MW'))}
    props={k:v for k,v in props.items() if v not in (None,0,'')}
    props.setdefault('capacityMW',0)
    out.append({'type':'Feature','geometry':g,'properties':props})
json.dump({'type':'FeatureCollection','features':out},open('plants_full.geojson','w'),separators=(',',':'))
import os;print(len(out),os.path.getsize('plants_full.geojson')/1e6,'MB',dict(c))
