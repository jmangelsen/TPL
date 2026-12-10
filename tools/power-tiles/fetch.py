import json,urllib.request,urllib.parse,sys,concurrent.futures as cf,time
def get(base,params,retries=4):
    url=base+'?'+urllib.parse.urlencode(params)
    for a in range(retries):
        try:
            return json.load(urllib.request.urlopen(url,timeout=90))
        except Exception as e:
            time.sleep(2*(a+1)); err=e
    raise err
def pull(name,base,where,fields,total,offset_step=2000,extra=None):
    def one(off):
        p=dict(where=where,outFields=fields,f='geojson',outSR=4326,resultOffset=off,resultRecordCount=offset_step,orderByFields='OBJECTID ASC')
        if extra:p.update(extra)
        return off,get(base,p)['features']
    feats={}
    with cf.ThreadPoolExecutor(6) as ex:
        for off,f in ex.map(one,range(0,total,offset_step)):
            feats[off]=f
    allf=[x for k in sorted(feats) for x in feats[k]]
    json.dump({'type':'FeatureCollection','features':allf},open(name,'w'),separators=(',',':'))
    print(name,len(allf))
L='https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/US_Electric_Power_Transmission_Lines/FeatureServer/0/query'
S='https://services6.arcgis.com/OO2s4OoyCZkYJ6oE/arcgis/rest/services/Substations/FeatureServer/0/query'
pull('lines_raw.geojson',L,'1=1','OBJECTID,TYPE,STATUS,SUB_1,SUB_2,OWNER,VOLTAGE,VOLT_CLASS',94619+2000,extra={'maxAllowableOffset':0.0003,'geometryPrecision':5})
pull('subs_raw.geojson',S,'1=1','OBJECTID,NAME,CITY,COUNTY,STATE,STATUS,LINES,MAX_VOLT,MIN_VOLT',77946+2000,extra={'geometryPrecision':5})
