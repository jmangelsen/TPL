export type EcologyService = 'nwi' | 'nhd' | 'nlcd';

/** Allowlisted public endpoints. Coordinates are numbers, not a free-form URL. */
export function publicEcologyUrl(kind: EcologyService, lng: number, lat: number): string {
  if (kind === 'nwi') {
    return 'https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0/query'
      + `?geometry=${lng},${lat}&geometryType=esriGeometryPoint&inSR=4326`
      + '&spatialRel=esriSpatialRelIntersects&distance=45&units=esriSRUnit_Meter'
      + '&outFields=ATTRIBUTE,WETLAND_TYPE,ACRES&returnGeometry=false&f=json&resultRecordCount=1';
  }
  if (kind === 'nhd') {
    return 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/6/query'
      + `?geometry=${lng},${lat}&geometryType=esriGeometryPoint&inSR=4326`
      + '&spatialRel=esriSpatialRelIntersects&distance=80&units=esriSRUnit_Meter'
      + '&outFields=GNIS_NAME,FTYPE,FCODE,LENGTHKM&returnGeometry=false&f=json&resultRecordCount=1';
  }
  const span = 0.01;
  const bbox = `${lng - span},${lat - span},${lng + span},${lat + span}`;
  return 'https://www.mrlc.gov/geoserver/mrlc_display/wms?service=WMS&version=1.1.1&request=GetFeatureInfo'
    + '&layers=NLCD_2021_Land_Cover_L48&query_layers=NLCD_2021_Land_Cover_L48'
    + `&bbox=${bbox}&width=101&height=101&srs=EPSG:4326&format=image/png`
    + '&info_format=application/json&x=50&y=50';
}

export function wetlandOverlayUrl(west: number, south: number, east: number, north: number): string {
  return 'https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0/query'
    + `?geometry=${west},${south},${east},${north}&geometryType=esriGeometryEnvelope&inSR=4326`
    + '&spatialRel=esriSpatialRelIntersects&outFields=ATTRIBUTE,WETLAND_TYPE,ACRES'
    + '&returnGeometry=true&outSR=4326&f=geojson&resultRecordCount=120&maxAllowableOffset=0.00015';
}
