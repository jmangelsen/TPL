"""Build a compact grid-connectivity graph for click-to-route.
Nodes = clusters of HIFLD line endpoints (snapped within SNAP_M) merged with the nearest
HIFLD substation (within SUB_M). Edges = HIFLD lines (>=69 kV, same filter as the tiles).
Plants (EIA-860 via EIA/HIFLD service) attach to the nearest node within PLANT_M.
Output: public/data/grid-graph.json"""
import json, math, sys, collections
SNAP_M, SUB_M, PLANT_M = 300, 600, 3000
CLASS_KV={'100-161':138,'220-287':230,'345':345,'500':500,'735 AND ABOVE':765,'DC':500,'UNDER 100':69,'SUB 100':69}
out = sys.argv[1] if len(sys.argv)>1 else 'grid-graph.json'
L=json.load(open('lines_raw.geojson'))['features']
S=json.load(open('subs_raw.geojson'))['features']
P=json.load(open('plants_full.geojson'))['features']
def hav(a,b):
    la1,la2=math.radians(a[1]),math.radians(b[1]); dl=math.radians(b[0]-a[0])
    h=math.sin((la2-la1)/2)**2+math.cos(la1)*math.cos(la2)*math.sin(dl/2)**2
    return 12742*math.asin(min(1,math.sqrt(h)))
def length(cs): return sum(hav(cs[i],cs[i+1]) for i in range(len(cs)-1))
pts=[]; edges=[]
for f in L:
    p=f['properties']; g=f.get('geometry')
    if not g: continue
    kv=p.get('VOLTAGE') or 0
    if not (kv and kv>0): kv=CLASS_KV.get(p.get('VOLT_CLASS'),0)
    if kv<69: continue
    parts=[g['coordinates']] if g['type']=='LineString' else g['coordinates']
    parts=[c for c in parts if len(c)>=2]
    if not parts: continue
    a=len(pts); pts.append(tuple(parts[0][0])); b=len(pts); pts.append(tuple(parts[-1][-1]))
    edges.append([p['OBJECTID'],a,b,sum(length(c) for c in parts),kv])
# union-find
par=list(range(len(pts)))
def find(x):
    while par[x]!=x: par[x]=par[par[x]]; x=par[x]
    return x
def union(a,b):
    a,b=find(a),find(b)
    if a!=b: par[a]=b
CELL=0.004
grid=collections.defaultdict(list)
for i,(x,y) in enumerate(pts): grid[(int(x//CELL),int(y//CELL))].append(i)
for (cx,cy),ids in grid.items():
    for dx in (-1,0,1):
        for dy in (-1,0,1):
            for j in grid.get((cx+dx,cy+dy),()):
                for i in ids:
                    if i<j and hav(pts[i],pts[j])*1000<=SNAP_M: union(i,j)
# substations
sg=collections.defaultdict(list)
subs=[]
for f in S:
    g=f.get('geometry')
    if not g: continue
    c=g['coordinates']; subs.append((f['properties']['OBJECTID'],tuple(c),f['properties'].get('NAME')))
    sg[(int(c[0]//0.01),int(c[1]//0.01))].append(len(subs)-1)
def nearest_sub(pt,maxm):
    cx,cy=int(pt[0]//0.01),int(pt[1]//0.01); best=None;bd=maxm/1000
    for dx in (-1,0,1):
        for dy in (-1,0,1):
            for k in sg.get((cx+dx,cy+dy),()):
                d=hav(pt,subs[k][1])
                if d<=bd: bd=d;best=k
    return best
sub_of_root={}
root_sub=collections.defaultdict(list)
for i,pt in enumerate(pts):
    k=nearest_sub(pt,SUB_M)
    if k is not None: root_sub[k].append(i)
for k,ids in root_sub.items():
    for i in ids[1:]: union(ids[0],i)
# compact node ids
roots={}; ncoord=[]; nsum=collections.defaultdict(lambda:[0,0,0])
for i,pt in enumerate(pts):
    r=find(i); s=nsum[r]; s[0]+=pt[0]; s[1]+=pt[1]; s[2]+=1
for r,(sx,sy,n) in nsum.items():
    roots[r]=len(ncoord); ncoord.append([round(sx/n,4),round(sy/n,4)])
node_sub={}
for k,ids in root_sub.items():
    nid=roots[find(ids[0])]
    node_sub.setdefault(nid,k)
    ncoord[nid]=[round(subs[k][1][0],4),round(subs[k][1][1],4)]
E2=[]
for oid,a,b,km,kv in edges:
    na,nb=roots[find(a)],roots[find(b)]
    E2+= [oid,na,nb,max(1,round(km*10)),int(kv)]
# substation OBJECTID -> node (any sub within SUB_M of a node)
ng=collections.defaultdict(list)
for i,(x,y) in enumerate(ncoord): ng[(int(x//0.02),int(y//0.02))].append(i)
def nearest_node(pt,maxm):
    cx,cy=int(pt[0]//0.02),int(pt[1]//0.02); best=None;bd=maxm/1000
    for dx in (-1,0,1):
        for dy in (-1,0,1):
            for k in ng.get((cx+dx,cy+dy),()):
                d=hav(pt,ncoord[k])
                if d<=bd: bd=d;best=k
    return best,bd
subnode={}
for k,(oid,c,name) in enumerate(subs):
    n,_=nearest_node(c,SUB_M)
    if n is not None: subnode[oid]=n
# line-vertex index so plants beside a line (not only at its ends) can attach
vg=collections.defaultdict(list)
edge_geo={}
for f in L:
    g=f.get('geometry'); p=f['properties']
    if not g: continue
    edge_geo[p['OBJECTID']]=g
oid_nodes={E2[i]:(E2[i+1],E2[i+2]) for i in range(0,len(E2),5)}
for oid in oid_nodes:
    g=edge_geo[oid]
    parts=[g['coordinates']] if g['type']=='LineString' else g['coordinates']
    for c in parts:
        step=max(1,len(c)//60)
        for v in c[::step]+[c[-1]]:
            vg[(int(v[0]//0.05),int(v[1]//0.05))].append((v[0],v[1],oid))
def nearest_vertex(pt,maxm):
    cx,cy=int(pt[0]//0.05),int(pt[1]//0.05); best=None;bd=maxm/1000
    for dx in (-2,-1,0,1,2):
        for dy in (-2,-1,0,1,2):
            for (x,y,oid) in vg.get((cx+dx,cy+dy),()):
                d=hav(pt,(x,y))
                if d<=bd: bd=d;best=oid
    return best,bd
plants=[];att=0;mode=collections.Counter()
for f in P:
    p=f['properties']; c=f['geometry']['coordinates']; mw=p.get('capacityMW') or 0
    n,d=nearest_node(c,PLANT_M); nodes=None
    if n is not None: nodes=[n]; mode['node']+=1
    else:
        oid,d=nearest_vertex(c,PLANT_M if mw<20 else 12000)
        if oid is not None: nodes=list(oid_nodes[oid]); mode['line']+=1
    if nodes is None: continue
    att+=1
    plants.append([p['id'],p.get('Plant_Name') or p.get('name'),round(mw,1),p.get('plantType'),nodes,round(c[0],4),round(c[1],4),round(d,1)])
print('attach modes',dict(mode))
deg=collections.Counter()
for i in range(0,len(E2),5): deg[E2[i+1]]+=1; deg[E2[i+2]]+=1
# components
cp=list(range(len(ncoord)))
def f2(x):
    while cp[x]!=x: cp[x]=cp[cp[x]]; x=cp[x]
    return x
for i in range(0,len(E2),5):
    a,b=f2(E2[i+1]),f2(E2[i+2])
    if a!=b: cp[a]=b
comp=collections.Counter(f2(i) for i in range(len(ncoord)))
big=comp.most_common(5)
print('points',len(pts),'nodes',len(ncoord),'edges',len(E2)//5,'subs->node',len(subnode),'plants attached',att,'/',len(P))
print('largest components (nodes):',[n for _,n in big],'components total',len(comp))
nodes_flat=[v for xy in ncoord for v in xy]
json.dump({'v':1,'built':'2026-12-09','params':{'snap_m':SNAP_M,'sub_m':SUB_M,'plant_m':PLANT_M},
  'sources':['HIFLD Electric Power Transmission Lines','HIFLD Substations','EIA-860/860M via Power_Plants_in_the_US'],
  'nodes':nodes_flat,'edges':E2,'plants':plants,'subs':{str(k):v for k,v in subnode.items()}},open(out,'w'),separators=(',',':'))
import os;print('bytes',os.path.getsize(out))
