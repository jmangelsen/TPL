"""Per water body (Natural Earth lakes/rivers, keyed by ne_id): nearby hydro plants (EIA-860 via
Power_Plants_in_the_US: Hydro_MW, HydroPS_MW) and the WRI Aqueduct 4.0 HUC6 basins it touches.
Output public/data/water/water-enrich.json"""
import json, math, sys, collections
W='../src2/public/data/water/'
R=json.load(open(W+'ne_rivers_na.geojson'))['features']
LK=json.load(open(W+'ne_lakes_na.geojson'))['features']
B=json.load(open(W+'aqueduct_huc6_na.geojson'))['features']
P=json.load(open('plants_full.geojson'))['features']
def hav(a,b):
    la1,la2=math.radians(a[1]),math.radians(b[1]); dl=math.radians(b[0]-a[0])
    h=math.sin((la2-la1)/2)**2+math.cos(la1)*math.cos(la2)*math.sin(dl/2)**2
    return 12742*math.asin(min(1,math.sqrt(h)))
def pip(pt,ring):
    x,y=pt;ins=False;j=len(ring)-1
    for i in range(len(ring)):
        xi,yi=ring[i][:2];xj,yj=ring[j][:2]
        if (yi>y)!=(yj>y) and x<(xj-xi)*(y-yi)/(yj-yi)+xi: ins=not ins
        j=i
    return ins
def polys(g):
    if g['type']=='Polygon': return [g['coordinates']]
    if g['type']=='MultiPolygon': return g['coordinates']
    return []
def lines(g):
    if g['type']=='LineString': return [g['coordinates']]
    if g['type']=='MultiLineString': return g['coordinates']
    if g['type'] in('Polygon',): return g['coordinates']
    if g['type']=='MultiPolygon': return [r for p in g['coordinates'] for r in p]
    return []
hydro=[]
for f in P:
    p=f['properties']; h=(p.get('Hydro_MW') or 0); ps=(p.get('Ps_MW') or 0)
    if h>0 or ps>0 or p.get('plantType')=='Hydro':
        hydro.append((f['geometry']['coordinates'],p['id'],p.get('Plant_Name') or p.get('name'),round(h,1),round(ps,1),p.get('Utility') or '',p.get('state') or ''))
print('hydro plants',len(hydro))
hg=collections.defaultdict(list)
for i,h in enumerate(hydro): hg[(int(h[0][0]//0.25),int(h[0][1]//0.25))].append(i)
basin_bbox=[]
for b in B:
    xs=[c[0] for poly in polys(b['geometry']) for c in poly[0]]; ys=[c[1] for poly in polys(b['geometry']) for c in poly[0]]
    basin_bbox.append((min(xs),min(ys),max(xs),max(ys)) if xs else None)
def basin_at(pt):
    for k,b in enumerate(B):
        bb=basin_bbox[k]
        if not bb or not(bb[0]<=pt[0]<=bb[2] and bb[1]<=pt[1]<=bb[3]): continue
        for poly in polys(b['geometry']):
            if pip(pt,poly[0]): return k
    return None
NEAR_KM=5
out={}
def enrich(f,kind):
    g=f['geometry']
    if not g: return None
    verts=[v for ln in lines(g) for v in ln]
    if not verts: return None
    step=max(1,len(verts)//400)
    sv=verts[::step]
    near={}
    for v in sv:
        cx,cy=int(v[0]//0.25),int(v[1]//0.25)
        for dx in (-1,0,1):
            for dy in (-1,0,1):
                for i in hg.get((cx+dx,cy+dy),()):
                    d=hav(v,hydro[i][0])
                    if d<=NEAR_KM and (i not in near or d<near[i]): near[i]=d
    hy=sorted(([hydro[i][1],hydro[i][2],hydro[i][3],hydro[i][4],round(d,1),hydro[i][5],hydro[i][6]] for i,d in near.items()),key=lambda r:-(r[2]+r[3]))
    bs=collections.OrderedDict()
    bstep=max(1,len(verts)//80)
    for v in verts[::bstep]:
        k=basin_at(v[:2])
        if k is not None and k not in bs: bs[k]=1
    basins=[[B[k]['properties'].get('huc6_code'),B[k]['properties'].get('basin_name'),B[k]['properties'].get('bws_label'),B[k]['properties'].get('bws_raw'),B[k]['properties'].get('bwd_score')] for k in bs]
    lenkm=round(sum(hav(ln[i],ln[i+1]) for ln in lines(g) for i in range(len(ln)-1)),0)
    return {'kind':kind,'hydro':hy[:40],'hydroCount':len(hy),'hydroMW':round(sum(r[2] for r in hy),1),'psMW':round(sum(r[3] for r in hy),1),'basins':basins,'lenKm':lenkm}
for f in R:
    e=enrich(f,'river')
    if e: out['r'+str(f['properties'].get('ne_id'))]=e
for f in LK:
    e=enrich(f,'lake')
    if e: out['l'+str(f['properties'].get('ne_id'))]=e
withh=sum(1 for v in out.values() if v['hydroCount'])
print('water bodies',len(out),'with hydro',withh)
hp=[[h[1],h[2],h[3],h[4],round(h[0][0],4),round(h[0][1],4),h[5],h[6]] for h in hydro]
json.dump({'v':1,'hydroPlants':hp,'near_km':NEAR_KM,'sources':{'hydro':'EIA-860/860M (Power_Plants_in_the_US service): Hydro_MW, HydroPS_MW','stress':'WRI Aqueduct 4.0 baseline water stress (HUC6, NA extract)','geometry':'Natural Earth 10m lakes / rivers+lake centerlines'},'items':out},open(sys.argv[1],'w'),separators=(',',':'))
import os;print(os.path.getsize(sys.argv[1]))
