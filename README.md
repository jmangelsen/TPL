<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/656b145d-fd29-46c7-9963-7689bab61e3c

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Map

The public grid map is `/map`. The other map routes are `/ground-truth/map` and `/ground-truth/water-stress`.

3D view is off until the 2D/3D control is switched. It uses the same keyless AWS Open Data Terrarium tiles as hillshade (`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`, encoding `terrarium`, tile size 256, max zoom 15). No API key and no environment variable. `VITE_MAPBOX_TOKEN` is unused.

In 3D, left-drag pans across the terrain. Right-drag, Ctrl-drag, or middle-button drag orbits the ground under the pointer (not the map center). Middle-drag changes bearing with horizontal movement and pitch with vertical movement, and it does not turn on the browser autoscroll cursor. Scroll zooms toward the cursor. Pinch and two-finger rotate work on a touch screen. Arrow keys pan; Shift+arrows change bearing and pitch. Pitch goes up to 85°. The terrain panel also has Orbit left/right, Tilt up/down, Zoom in/out, and Reset. Those buttons hold the selected feature when one is selected, otherwise the last point under the cursor. Reset returns to north and a 58° pitch while keeping that anchor and the current zoom.

The mesh exaggeration follows zoom so mountains read at a regional scale: about 4× at zoom 5, 3× at zoom 8, and 1.5× from zoom 12. The slider is the close-in value (1× to 5×, default 1.5×) and scales that curve. Flat country stays flat — the curve only multiplies elevation the DEM already has. The terrain panel shows the applied scale and a status of loading, on, or failed. Readouts, contours, slope, profiles, and area stats use true elevation (the terrain sample divided by the exaggeration currently on the mesh). A subtle hillshade and a dark sky/fog horizon turn on with 3D. Lake and basin fills drop to a light tint in 3D so they do not sheet the terrain; their outlines stay. Slope shading covers the near and mid field and fades toward the edge. Transmission lines drape on the mesh. Fuel colors, voltage tiers, and the plant capacity gates live in `src/lib/gridStyle.ts`. Plants draw as fuel marks; capacity columns are an optional Analysis view in the terrain panel. 345 kV and plants of 500 MW and up show from a national zoom; lower voltages and smaller plants appear as you zoom in. OpenMapTiles buildings extrude at zoom 13 and above where the tiles include `render_height`.

The right-hand dock (3D only) replaces the separate terrain card and the floating reachability card. Icon tabs are Terrain, Analysis, Lighting, and Layers. It collapses to a rail, and compact mode drops the hint text. Keyboard shortcuts, ignored while typing: `3` toggles 3D, `N` toggles night, `R` resets the orbit, `C` toggles contours, and `?` opens the shortcut list. Search and a click on a plant, line, substation, or model fly the camera there without dropping pitch.

Lighting uses the real date and the camera. The map opens on Day (solar noon). Dusk and Night jump to today’s sunset and solar midnight; the hour slider sets a clock time; Now uses the current time. None of those turn on by themselves. Sun position comes from suncalc. The same instant drives a deck.gl ambient light and sun light (plant and campus models use lit materials) and the MapLibre sky, fog, and hillshade direction. Fog thickens as the camera pitches toward the horizon and thins again at night so the ground stays dark. Shadows are optional and off by default. At night the basemap, imagery, and terrain drop toward a near-black blue under a veil, with the hillshade still faintly visible and transmission lines given a slight warm lift so they stay readable. NASA Black Marble (VIIRS, public domain) is only a regional drape: full through zoom 9, gone by zoom 10, drawn additively under place labels and the grid. The lifted black floor goes to true black, a blurred luminance keeps 500 m cells from reading as blocks, and the ramp stays dark sodium-amber with alpha under 0.4. From zoom 10 the drape is replaced by instanced point lights sampled from the vector tiles already on the map. Arterials and motorways are about 25 m apart and residential streets about 36 m, coarser at zoom 10, with a tiny core and a soft additive halo. Most lamps are sodium amber; arterials and downtowns mix in 4000K white. From zoom 10 through 13, Black Marble radiance brightens and fills the real downtowns, refineries, and interchanges, and leaves dark country nearly unlit. The count is capped per tile (about 4,000, and 5,000 up close) and again at about 120,000 lamps for the whole frame, drawn in per-tile chunks. The layer publishes from the tiles already on the map the moment night turns on, then refills when the camera settles and when the road tiles finish loading. The grid covers the pitched view, feathers across the last tile ring, and Black Marble fades back in past the lamps. From zoom 14 the streets are real-width asphalt ribbons with a lighter edge, sidewalks and curbs join at zoom 16, and buildings are plain extruded masses seated on the terrain: warm-gray in the day, dark slate at night (roofs a step lighter, a thin lighter edge) with a soft warm lift at the base near lit streets. There is no window texture. USGS Imagery Only (public domain, United States) is the satellite drape on the Layers tab and the Map / Satellite control. The map asks for MSAA and caps device pixels at 2.

Contours, slope, and area stats still run from the dock’s Analysis tab. The elevation samples stay on the map thread, with a cache, and the contour and slope image are built in a worker. The hover readout updates once per frame and skips a repeat of the same text. The terrain panel shows latitude, longitude, elevation in meters and feet, and slope percent under the cursor. Contours are labeled and can be drawn at 10, 20, 50, or 100 ft. Slope shading uses 0–2%, 2–5%, 5–10%, 10–15%, and over 15%. Aspect shading is the alternative. Contours and shading sample the view at zoom 9 and closer. Profile draws a line from two or more clicks, or follows a selected transmission line, and charts elevation against distance with min, max, gain, loss, and max grade. Area draws a polygon (these maps have no parcel layer) and reports min, max, mean elevation, relief, mean and max slope, the share of samples under 5% slope, and a cut/fill volume to a flat pad at the mean elevation. Cut/fill is a rule-of-thumb estimate: no bulking, no roads, and not a survey.

Terrarium resolution is about `156543 / 2^z` meters per pixel at the equator, times `cos(latitude)`, and the tiles stop at zoom 15 (about 5 m at the equator, about 4 m at 40°N). The underlying elevation is often SRTM near 30 m or 3DEP near 10 m, even where the tiles are finer. Treat the numbers as a grid estimate. `npm run test:terrain` checks the slope, profile, and cut/fill math on a synthetic surface.
