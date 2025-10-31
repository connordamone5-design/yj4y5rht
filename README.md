# Pictop – Full Multiplayer (Netlify + Railway)

This package contains the **client** (front-end) and **server** (back-end) to run Pictop with real rooms, round sync, and reveal timelines.

## Deploy

### 1) Deploy the server to Railway
1. Create a new Railway project.
2. Add a Node.js service.
3. Upload the `/server` folder (or connect your repo and set the root to `/server`).
4. Deploy. Copy the **public URL** (e.g., `https://pictop-xyz.up.railway.app`).

### 2) Deploy the client to Netlify
1. In Netlify, create a new site from the `/client` folder or drag-drop it.
2. Edit `/client/index.html` and set:
   ```html
   <script>
     window.PICTOP_SERVER_URL = "YOUR_RAILWAY_URL_HERE";
   </script>
   ```
3. Redeploy. Open your site and create/join rooms.

## How to Play
- Create a room → share the 4-letter code.
- Everyone joins, sets a name, and clicks **Ready**.
- Host presses **Start**.
- Everyone edits a blank canvas for Round 1.
- Press **Done** to lock in. The round advances **only when everyone is done**.
- Images rotate every round so you never see your own until the end.
- After N rounds (N = players), the **Reveal** shows how your image evolved.

## Notes
- Server stores images **in memory** (base64) for simplicity. Use a real storage (e.g., Supabase) if you want persistence.
- Canvas internal size is 1280×800, scaled to fit the responsive stage. Tools panel is <= 250px.
- The overlay tool supports drag + simple resize (corner handle).

Enjoy!
