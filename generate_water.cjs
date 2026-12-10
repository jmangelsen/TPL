const fs = require('fs');
const path = require('path');

const bwsLabels = ['Low', 'Low-Medium', 'Medium', 'High', 'Extremely High'];
const features = [];

// Generate a grid of rough "basins" across NA
let id = 1;
for (let lon = -130; lon <= -60; lon += 4) {
  for (let lat = 25; lat <= 55; lat += 3) {
    const stressScore = Math.random() * 5;
    let labelIndex = Math.floor(stressScore);
    if (labelIndex > 4) labelIndex = 4;
    
    // Add some noise to coordinates to make them look less like a perfect grid
    const coords = [
      [lon + Math.random(), lat + Math.random()],
      [lon + 4 + Math.random(), lat + Math.random()],
      [lon + 4 + Math.random(), lat + 3 + Math.random()],
      [lon + Math.random(), lat + 3 + Math.random()],
      [lon + Math.random(), lat + Math.random()]
    ];
    // Must be a closed linear ring
    coords[4] = [...coords[0]];

    // States logic roughly based on long/lat
    let state = 'Unknown';
    if (lon >= -90 && lon <= -80 && lat >= 38 && lat <= 45) {
      state = ['MI', 'OH', 'IN', 'IL', 'WI'][Math.floor(Math.random() * 5)];
    } else {
      state = 'NA';
    }

    features.push({
      "type": "Feature",
      "properties": {
        "basin_name": `Basin ${id}`,
        "huc6_code": `HUC6-${10000 + id}`,
        "bws_score": stressScore.toFixed(2),
        "bws_label": bwsLabels[labelIndex],
        "bws_raw": (stressScore / 5 * 100).toFixed(1),
        "bwd_score": (Math.random() * 5).toFixed(2),
        "country": lat > 49 ? 'Canada' : (lat < 30 ? 'Mexico' : 'US'),
        "states_covered": [state]
      },
      "geometry": { "type": "Polygon", "coordinates": [coords] },
      "id": id
    });
    id++;
  }
}

const geojson = {
  "type": "FeatureCollection",
  "features": features
};

const dir = path.join(__dirname, 'public', 'data', 'water');
if (!fs.existsSync(dir)){
    fs.mkdirSync(dir, { recursive: true });
}
fs.writeFileSync(path.join(dir, 'aqueduct_huc6_na.geojson'), JSON.stringify(geojson));
console.log('Generated mock water basins.');
