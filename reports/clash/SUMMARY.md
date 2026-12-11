# Clash detection

Generated 2026-12-11T06:32:42.932Z.

Magnitudes are meters (square meters for footprint overlap). Counts include every clash. Each JSON file keeps the worst 4,000.

| State | Total | line-below-terrain | line-clearance | line-structure | solar-building | solar-road | structure-overlap | terrain-cut | terrain-gap | tower-in-footprint | tower-on-water | tower-overlap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CO | 993 | 25 | 20 | 64 | 2 | 0 | 11 | 0 | 0 | 0 | 56 | 815 |
| TX | 3593 | 23 | 74 | 231 | 0 | 0 | 44 | 0 | 0 | 3 | 76 | 3142 |
| TN | 417 | 69 | 161 | 21 | 1 | 0 | 7 | 0 | 0 | 0 | 15 | 143 |
| MS | 191 | 5 | 31 | 47 | 0 | 0 | 4 | 0 | 0 | 0 | 8 | 96 |
| VA | 1096 | 50 | 66 | 67 | 0 | 0 | 21 | 1 | 1 | 2 | 30 | 858 |
| OH | 1741 | 126 | 789 | 64 | 1 | 1 | 13 | 1 | 0 | 0 | 61 | 685 |
| campuses | 27 | 0 | 25 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## Notes

- CO: OpenMapTiles: 140 tiles, 383 buildings, 2541 roads near campuses, plants, solar, and turbines.
- TX: OpenMapTiles: 140 tiles, 80 buildings, 668 roads near campuses, plants, solar, and turbines.
- TN: OpenMapTiles: 140 tiles, 205 buildings, 1520 roads near campuses, plants, solar, and turbines.
- MS: OpenMapTiles: 88 tiles, 76 buildings, 425 roads near campuses, plants, solar, and turbines.
- VA: OpenMapTiles: 140 tiles, 258 buildings, 1639 roads near campuses, plants, solar, and turbines.
- OH: OpenMapTiles: 140 tiles, 666 buildings, 1549 roads near campuses, plants, solar, and turbines.
- campuses: Campus job checks terrain, structure overlap, and nearby HIFLD centerlines. Tower spans are in the state reports.

## Worst 25

- **high** structure-overlap 2891.68 m at 36.66344469117635, -82.10407018661499 (VA) osm-plant-way-151181938--82.10367,36.66330, osm-plant-way-151181938--82.10403,36.66379 — footprints overlap by 2891.68 m² — /map?cam=-82.10407,36.66344,16,52,18&grid=realistic
- **high** structure-overlap 2322.62 m at 40.09248553872217, -104.88827705383301 (CO) osm-plant-way-686961840--104.88784,40.09264, osm-plant-way-686961840-cooling — footprints overlap by 2322.62 m² — /map?cam=-104.88828,40.09249,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 40.2166536425172, -103.68493705028828 (CO) osm-plant-way-725045410--103.68455,40.21707, osm-plant-way-725045410-boiler — footprints overlap by 2287.86 m² — /map?cam=-103.68494,40.21665,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 31.842660206785002, -102.31619226339967 (TX) osm-plant-way-402680483--102.31588,31.84275, osm-plant-way-402680483--102.31609,31.84265 — footprints overlap by 2287.86 m² — /map?cam=-102.31619,31.84266,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 29.5929593236469, -97.97276018232884 (TX) osm-plant-way-822266710--97.97242,29.59333, osm-plant-way-822266710-cooling — footprints overlap by 2287.86 m² — /map?cam=-97.97276,29.59296,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 28.693465294259145, -96.54436370376857 (TX) osm-plant-way-515589171--96.54397,28.69368, osm-plant-way-515589171--96.54399,28.69344 — footprints overlap by 2287.86 m² — /map?cam=-96.54436,28.69347,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 32.12610344873588, -96.10193676205174 (TX) osm-plant-way-460979363--96.10165,32.12645, osm-plant-way-460979363-cooling — footprints overlap by 2287.86 m² — /map?cam=-96.10194,32.1261,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 31.891629551990714, -96.11154914876629 (TX) osm-plant-way-422731521--96.11098,31.89186, osm-plant-way-422731521-cooling — footprints overlap by 2287.86 m² — /map?cam=-96.11155,31.89163,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 29.287471510028237, -96.06846256234168 (TX) osm-plant-way-520385241--96.06807,29.28756, osm-plant-way-520385241--96.06777,29.28767 — footprints overlap by 2287.86 m² — /map?cam=-96.06846,29.28747,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 29.396654650867177, -95.7379124972564 (TX) osm-plant-relation-15728184--95.73753,29.39689, osm-plant-relation-15728184--95.73794,29.39662 — footprints overlap by 2287.86 m² — /map?cam=-95.73791,29.39665,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 33.697657734842124, -95.55769429101342 (TX) osm-plant-way-293287877--95.55742,33.69799, osm-plant-way-293287877-boiler — footprints overlap by 2287.86 m² — /map?cam=-95.55769,33.69766,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 29.724987175314393, -95.17612079296023 (TX) osm-plant-way-422731523--95.17579,29.72495, osm-plant-way-422731523-boiler — footprints overlap by 2287.86 m² — /map?cam=-95.17612,29.72499,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 29.625990519464416, -95.04690116990731 (TX) osm-plant-way-585622300--95.04660,29.62622, osm-plant-way-585622300-cooling — footprints overlap by 2287.86 m² — /map?cam=-95.0469,29.62599,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 35.227548782273345, -85.09116084222104 (TN) osm-plant-way-1215533552--85.09084,35.22774, osm-plant-way-1215533552-cooling — footprints overlap by 2287.86 m² — /map?cam=-85.09116,35.22755,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 37.866755704529915, -78.38135134217464 (VA) osm-plant-way-82950820--78.38091,37.86702, osm-plant-way-82950820--78.38061,37.86678 — footprints overlap by 2287.86 m² — /map?cam=-78.38135,37.86676,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 37.866498788247355, -78.38104735753411 (VA) osm-plant-way-82950820--78.38061,37.86678, osm-plant-way-82950820--78.38031,37.86653 — footprints overlap by 2287.86 m² — /map?cam=-78.38105,37.8665,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 37.696130374525104, -78.28506656139487 (VA) osm-plant-way-149697932--78.28473,37.69621, osm-plant-way-149697932--78.28423,37.69620 — footprints overlap by 2287.86 m² — /map?cam=-78.28507,37.69613,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 37.94832143216441, -76.71206569745858 (VA) osm-plant-way-149961180--76.71179,37.94839, osm-plant-way-149961180-boiler — footprints overlap by 2287.86 m² — /map?cam=-76.71207,37.94832,16,52,18&grid=realistic
- **high** structure-overlap 2287.86 m at 41.146700660321684, -80.85444351426568 (OH) osm-plant-way-1558964638--80.85405,41.14714, osm-plant-way-1558964638-boiler — footprints overlap by 2287.86 m² — /map?cam=-80.85444,41.1467,16,52,18&grid=realistic
- **high** structure-overlap 2208.01 m at 33.37639642179104, -89.21818426831827 (MS) osm-plant-way-165359000--89.21777,33.37662, osm-plant-way-165359000-coal — footprints overlap by 2208.01 m² — /map?cam=-89.21818,33.3764,16,52,18&grid=realistic
- **high** structure-overlap 1728 m at 28.693465294259145, -96.54436370376857 (TX) osm-plant-way-515589171--96.54397,28.69368, osm-plant-way-515589171-switch — footprints overlap by 1728 m² — /map?cam=-96.54436,28.69347,16,52,18&grid=realistic
- **high** structure-overlap 1728 m at 30.25631239134321, -93.73671695643466 (TX) osm-plant-way-426353553--93.73642,30.25665, osm-plant-way-426353553-switch — footprints overlap by 1728 m² — /map?cam=-93.73672,30.25631,16,52,18&grid=realistic
- **high** structure-overlap 1138.33 m at 40.486485322474124, -107.18529939651489 (CO) osm-plant-way-864234576--107.18505,40.48660, osm-plant-way-864234576-coal — footprints overlap by 1138.33 m² — /map?cam=-107.1853,40.48649,16,52,18&grid=realistic
- **high** structure-overlap 953.97 m at 38.63331569814949, -104.7068738937378 (CO) osm-plant-way-419082250--104.70665,38.63333, osm-plant-way-419082250--104.70710,38.63342 — footprints overlap by 953.97 m² — /map?cam=-104.70687,38.63332,16,52,18&grid=realistic
- **high** structure-overlap 893.21 m at 29.47184609325778, -95.62306880950928 (TX) osm-plant-way-420139935--95.62278,29.47192, osm-plant-way-420139935-switch — footprints overlap by 893.21 m² — /map?cam=-95.62307,29.47185,16,52,18&grid=realistic
