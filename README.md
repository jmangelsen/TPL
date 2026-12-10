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

3D view (off until the 2D/3D control is switched) uses the same keyless AWS Open Data Terrarium tiles as hillshade. No API key and no environment variable. `VITE_MAPBOX_TOKEN` is unused.
