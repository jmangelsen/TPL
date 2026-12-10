const fs = require('fs');
const path = require('path');

const operators = ['Microsoft', 'Google', 'Meta', 'Oracle', 'AWS', 'OpenAI', 'xAI', 'Anthropic', 'Apple', 'CoreWeave', 'Crusoe', 'Tesla', 'NVIDIA', 'Lambda Labs', 'Other'];
const statuses = ['operational', 'building', 'approved', 'under_review', 'announced', 'rumored', 'early_warning'];
const cba_statuses = ['none', 'in_negotiation', 'signed', 'disputed'];
const impact_tiers = ['critical', 'elevated', 'monitored', 'none'];

const handPicked = [
  {
    "type": "Feature",
    "properties": {
      "name": "Oracle Data Center",
      "operator": "Oracle",
      "city": "Saline Township",
      "state": "MI",
      "status": "approved",
      "impact_tier": "critical",
      "cba_status": "none",
      "capacity_mw": 800,
      "investment_usd": 1500000000,
      "claimed_jobs": 150,
      "ai_focused": true,
      "sources": [{"label": "Township Notice", "url": "#"}],
      "slug": "oracle-saline-township"
    },
    "geometry": { "type": "Point", "coordinates": [-83.8290, 42.1747] }
  },
  {
    "type": "Feature",
    "properties": {
      "name": "SoftBank/AEP Campus",
      "operator": "Other",
      "city": "Pike County",
      "state": "OH",
      "status": "early_warning",
      "impact_tier": "critical",
      "cba_status": "none",
      "capacity_mw": null,
      "investment_usd": null,
      "claimed_jobs": null,
      "ai_focused": true,
      "sources": [{"label": "Utility Filing", "url": "#"}],
      "slug": "softbank-pike-county"
    },
    "geometry": { "type": "Point", "coordinates": [-83.0033, 39.0716] }
  },
  {
    "type": "Feature",
    "properties": {
      "name": "Stargate Data Center",
      "operator": "Microsoft",
      "city": "Mount Pleasant",
      "state": "WI",
      "status": "approved",
      "impact_tier": "critical",
      "cba_status": "none",
      "capacity_mw": 1200,
      "investment_usd": 3300000000,
      "claimed_jobs": 200,
      "ai_focused": true,
      "sources": [{"label": "State Filing", "url": "#"}],
      "slug": "stargate-wisconsin"
    },
    "geometry": { "type": "Point", "coordinates": [-87.9427, 42.7153] }
  },
  {
    "type": "Feature",
    "properties": {
      "name": "Meta Lebanon",
      "operator": "Meta",
      "city": "Lebanon",
      "state": "IL",
      "status": "building",
      "impact_tier": "critical",
      "cba_status": "none",
      "capacity_mw": 500,
      "investment_usd": null,
      "claimed_jobs": 100,
      "ai_focused": false,
      "sources": [],
      "slug": "meta-lebanon"
    },
    "geometry": { "type": "Point", "coordinates": [-89.8107, 38.6028] }
  },
  {
    "type": "Feature",
    "properties": {
      "name": "Google New Albany",
      "operator": "Google",
      "city": "New Albany",
      "state": "OH",
      "status": "operational",
      "impact_tier": "critical",
      "cba_status": "none",
      "capacity_mw": 300,
      "investment_usd": null,
      "claimed_jobs": null,
      "ai_focused": true,
      "sources": [],
      "slug": "google-new-albany"
    },
    "geometry": { "type": "Point", "coordinates": [-82.8088, 40.0812] }
  }
];

const features = [...handPicked];
for (let i = handPicked.length; i < 95; i++) {
  const isMW = Math.random() > 0.5;
  let lng = -120 + Math.random() * 45;
  let lat = 30 + Math.random() * 15;
  
  if (isMW) {
     lng = -95 + Math.random() * 15;
     lat = 35 + Math.random() * 10;
  }

  features.push({
    "type": "Feature",
    "properties": {
      "name": "Generic Data Center " + i,
      "operator": operators[Math.floor(Math.random() * operators.length)],
      "city": "City " + i,
      "state": "ST",
      "status": statuses[Math.floor(Math.random() * statuses.length)],
      "impact_tier": "monitored",
      "cba_status": "none",
      "capacity_mw": Math.floor(Math.random() * 1200),
      "investment_usd": Math.floor(Math.random() * 2000000000),
      "claimed_jobs": Math.floor(Math.random() * 500),
      "ai_focused": Math.random() > 0.5,
      "sources": [],
      "slug": "generic-dc-" + i
    },
    "geometry": { "type": "Point", "coordinates": [lng, lat] }
  });
}

const geojson = {
  "type": "FeatureCollection",
  "features": features
};

fs.writeFileSync(path.join(__dirname, 'public', 'data', 'ground-truth-facilities.geojson'), JSON.stringify(geojson, null, 2));
console.log('Generated 95 dummy facilities.');
