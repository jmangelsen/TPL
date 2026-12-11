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

In 3D, left-drag pans across the terrain. Right-drag or Ctrl-drag orbits the ground under the pointer (not the map center). Scroll zooms toward the cursor. Pinch and two-finger rotate work on a touch screen. Arrow keys pan; Shift+arrows change bearing and pitch. Pitch goes up to 85°. The terrain panel also has Orbit left/right, Tilt up/down, Zoom in/out, and Reset. Those buttons hold the selected feature when one is selected, otherwise the last point under the cursor. Reset returns to north and a 58° pitch while keeping that anchor and the current zoom.

Vertical exaggeration defaults to 1.5× and the slider runs from 1× to 5×. It only stretches the mesh. Readouts, contours, slope, profiles, and area stats use true elevation (the terrain sample divided by the exaggeration). Hillshade and a dark sky/fog horizon turn on with 3D. Transmission lines drape on the mesh and keep their voltage colors. Power plants are columns seated on the mesh, with height following nameplate capacity. OpenMapTiles buildings extrude at zoom 13 and above where the tiles include `render_height`.

The terrain panel (3D only) shows latitude, longitude, elevation in meters and feet, and slope percent under the cursor. Contours are labeled and can be drawn at 10, 20, 50, or 100 ft. Slope shading uses 0–2%, 2–5%, 5–10%, 10–15%, and over 15%. Aspect shading is the alternative. Contours and shading sample the view at zoom 9 and closer. Profile draws a line from two or more clicks, or follows a selected transmission line, and charts elevation against distance with min, max, gain, loss, and max grade. Area draws a polygon (these maps have no parcel layer) and reports min, max, mean elevation, relief, mean and max slope, the share of samples under 5% slope, and a cut/fill volume to a flat pad at the mean elevation. Cut/fill is a rule-of-thumb estimate: no bulking, no roads, and not a survey.

Terrarium resolution is about `156543 / 2^z` meters per pixel at the equator, times `cos(latitude)`, and the tiles stop at zoom 15 (about 5 m at the equator, about 4 m at 40°N). The underlying elevation is often SRTM near 30 m or 3DEP near 10 m, even where the tiles are finer. Treat the numbers as a grid estimate. `npm run test:terrain` checks the slope, profile, and cut/fill math on a synthetic surface.
