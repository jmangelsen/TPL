# Clash detection

Generated 2026-12-11T07:31:26.977Z.

Magnitudes are meters (square meters for footprint overlap). Counts include every clash. Each JSON file keeps the worst 4,000.

| State | Total | line-below-terrain | line-clearance | line-structure | solar-building | solar-road | structure-overlap | terrain-cut | terrain-gap | tower-in-footprint | tower-on-water |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CO | 134 | 0 | 1 | 68 | 2 | 0 | 5 | 0 | 0 | 1 | 57 |
| TX | 352 | 0 | 5 | 246 | 0 | 0 | 20 | 0 | 0 | 7 | 74 |
| TN | 73 | 1 | 17 | 37 | 1 | 0 | 1 | 0 | 0 | 1 | 15 |
| MS | 62 | 0 | 3 | 49 | 0 | 0 | 2 | 0 | 0 | 0 | 8 |
| VA | 123 | 1 | 13 | 72 | 0 | 0 | 5 | 1 | 1 | 2 | 28 |
| OH | 156 | 1 | 11 | 77 | 1 | 1 | 3 | 1 | 0 | 0 | 61 |
| campuses | 27 | 0 | 25 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## Notes

- CO: OpenMapTiles: 140 tiles, 383 buildings, 2541 roads near campuses, plants, solar, and turbines.
- TX: OpenMapTiles: 140 tiles, 80 buildings, 668 roads near campuses, plants, solar, and turbines.
- TN: OpenMapTiles: 140 tiles, 205 buildings, 1520 roads near campuses, plants, solar, and turbines.
- MS: OpenMapTiles: 88 tiles, 76 buildings, 425 roads near campuses, plants, solar, and turbines.
- VA: OpenMapTiles: 140 tiles, 258 buildings, 1639 roads near campuses, plants, solar, and turbines.
- OH: OpenMapTiles: 140 tiles, 666 buildings, 1549 roads near campuses, plants, solar, and turbines.
- campuses: Campus job checks terrain, structure overlap, and nearby HIFLD centerlines. Tower spans are in the state reports.

## Worst 25

- **high** structure-overlap 2724.48 m at 37.69424624709757, -105.92779397964478 (CO) osm-plant-way-398648293--105.92745,37.69446, osm-plant-way-398648293--105.92747,37.69446 — footprints overlap by 2724.48 m² — /map?cam=-105.92779,37.69425,16,52,18&grid=realistic
- **high** structure-overlap 1010.01 m at 28.693465294259145, -96.54436370376857 (TX) osm-plant-way-515589171--96.54397,28.69368, osm-plant-way-515589171--96.54399,28.69344 — footprints overlap by 1010.01 m² — /map?cam=-96.54436,28.69347,16,52,18&grid=realistic
- **high** structure-overlap 823.01 m at 31.842660206785002, -102.31619226339967 (TX) osm-plant-way-402680483--102.31588,31.84275, osm-plant-way-402680483--102.31609,31.84265 — footprints overlap by 823.01 m² — /map?cam=-102.31619,31.84266,16,52,18&grid=realistic
- **high** structure-overlap 763.2 m at 29.287471510028237, -96.06846256234168 (TX) osm-plant-way-520385241--96.06807,29.28756, osm-plant-way-520385241--96.06777,29.28767 — footprints overlap by 763.2 m² — /map?cam=-96.06846,29.28747,16,52,18&grid=realistic
- **high** structure-overlap 723.3 m at 32.293608354877705, -88.74552011489868 (MS) osm-plant-way-852162535--88.74526,32.29333, osm-plant-way-852162535--88.74485,32.29280 — footprints overlap by 723.3 m² — /map?cam=-88.74552,32.29361,16,52,18&grid=realistic
- **high** solar-building 555.91 m at 37.59882589101589, -105.9522557258606 (CO) uspvdb-400145, omt:86 — solar overlaps building omt:86 — /map?cam=-105.95226,37.59883,16,52,18&grid=realistic
- **high** structure-overlap 550.26 m at 38.63312734098104, -104.7063237673106 (CO) osm-plant-way-419082250--104.70594,38.63338, osm-plant-way-419082250--104.70631,38.63344 — footprints overlap by 550.26 m² — /map?cam=-104.70632,38.63313,16,52,18&grid=realistic
- **high** structure-overlap 410.05 m at 37.866755704529915, -78.38135134217464 (VA) osm-plant-way-82950820--78.38091,37.86702, osm-plant-way-82950820--78.38061,37.86678 — footprints overlap by 410.05 m² — /map?cam=-78.38135,37.86676,16,52,18&grid=realistic
- **high** structure-overlap 385.01 m at 37.15905590340306, -76.91729894862938 (VA) osm-plant-way-856981056--76.91683,37.15932, osm-plant-way-856981056--76.91731,37.15897 — footprints overlap by 385.01 m² — /map?cam=-76.9173,37.15906,16,52,18&grid=realistic
- **high** structure-overlap 373.33 m at 37.866498788247355, -78.38104735753411 (VA) osm-plant-way-82950820--78.38061,37.86678, osm-plant-way-82950820--78.38031,37.86653 — footprints overlap by 373.33 m² — /map?cam=-78.38105,37.8665,16,52,18&grid=realistic
- **high** structure-overlap 356.39 m at 40.25504802184847, -80.64713716506958 (OH) osm-plant-way-421339304--80.64675,40.25491, osm-plant-way-421339304--80.64693,40.25498 — footprints overlap by 356.39 m² — /map?cam=-80.64714,40.25505,16,52,18&grid=realistic
- **high** structure-overlap 331.31 m at 41.907211772951115, -80.77144145965576 (OH) osm-plant-way-1314971474--80.77121,41.90708, osm-plant-way-1314971474--80.77069,41.90733 — footprints overlap by 331.31 m² — /map?cam=-80.77144,41.90721,16,52,18&grid=realistic
- **high** solar-building 250.96 m at 35.190767418945214, -89.79953169822693 (TN) uspvdb-405312, omt:8 — solar overlaps building omt:8 — /map?cam=-89.79953,35.19077,16,52,18&grid=realistic
- **high** structure-overlap 229.35 m at 37.696130374525104, -78.28506656139487 (VA) osm-plant-way-149697932--78.28473,37.69621, osm-plant-way-149697932--78.28423,37.69620 — footprints overlap by 229.35 m² — /map?cam=-78.28507,37.69613,16,52,18&grid=realistic
- **high** structure-overlap 201.5 m at 29.694842829623187, -95.04095935265752 (TX) osm-plant-way-614079726--95.04059,29.69492, osm-plant-way-614079726--95.04091,29.69491 — footprints overlap by 201.5 m² — /map?cam=-95.04096,29.69484,16,52,18&grid=realistic
- **high** structure-overlap 173.39 m at 28.99048021322011, -95.40754795074463 (TX) osm-plant-way-1072756160--95.40732,28.99044, osm-plant-way-1072756160--95.40733,28.99047 — footprints overlap by 173.39 m² — /map?cam=-95.40755,28.99048,16,52,18&grid=realistic
- **high** structure-overlap 172.04 m at 38.07385683293995, -77.51504509349895 (VA) osm-plant-way-96277267--77.51461,38.07408, osm-plant-way-96277267--77.51493,38.07419 — footprints overlap by 172.04 m² — /map?cam=-77.51505,38.07386,16,52,18&grid=realistic
- **high** structure-overlap 169.88 m at 29.721825180852107, -95.12851172839274 (TX) osm-plant-way-1119989473--95.12823,29.72205, osm-plant-way-1119989473--95.12823,29.72175 — footprints overlap by 169.88 m² — /map?cam=-95.12851,29.72183,16,52,18&grid=realistic
- **high** tower-in-footprint 168.09 m at 36.929842966619304, -82.19856977462769 (VA) osm-node-1697133988, osm-plant-way-454531873-stack — tower sits inside plant-stack osm-plant-way-454531873-stack — /map?cam=-82.19857,36.92984,16,52,18&grid=realistic
- **high** tower-in-footprint 165.97 m at 39.85851240588656, -105.22419691085815 (CO) osm-node-10561769552, osm-plant-way-636369881-stack — tower sits inside plant-stack osm-plant-way-636369881-stack — /map?cam=-105.2242,39.85851,16,52,18&grid=realistic
- **high** tower-in-footprint 150.8 m at 31.055709717343504, -97.31410503387451 (TX) osm-node-4578274625, osm-plant-way-462426909-stack-b — tower sits inside plant-stack osm-plant-way-462426909-stack-b — /map?cam=-97.31411,31.05571,16,52,18&grid=realistic
- **high** structure-overlap 141.3 m at 29.396654650867177, -95.7379124972564 (TX) osm-plant-relation-15728184--95.73753,29.39689, osm-plant-relation-15728184--95.73794,29.39662 — footprints overlap by 141.3 m² — /map?cam=-95.73791,29.39665,16,52,18&grid=realistic
- **high** structure-overlap 127.74 m at 29.626089536248998, -95.04688739776611 (TX) osm-plant-way-585622300--95.04685,29.62603, osm-plant-way-585622300--95.04660,29.62622 — footprints overlap by 127.74 m² — /map?cam=-95.04689,29.62609,16,52,18&grid=realistic
- **high** tower-in-footprint 123.05 m at 31.756561164012496, -106.37525081634521 (TX) osm-node-11935852088, osm-plant-way-960178963-cooling — tower sits inside plant-cooling osm-plant-way-960178963-cooling — /map?cam=-106.37525,31.75656,16,52,18&grid=realistic
- **high** tower-in-footprint 121.75 m at 32.72741843488316, -97.21668720245361 (TX) osm-node-310425404, osm-plant-way-624148225-cooling — tower sits inside plant-cooling osm-plant-way-624148225-cooling — /map?cam=-97.21669,32.72742,16,52,18&grid=realistic
