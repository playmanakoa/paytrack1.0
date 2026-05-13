# PayTrack — Play Manakoa

Sports registration, payment tracking, and team management dashboard.

---

## Deploy to Netlify (Step by Step)

### What you're uploading
This folder is a complete React app. Netlify will build it automatically.

---

### Step 1 — Upload to GitHub

1. Go to **github.com** and sign in (create a free account if needed)
2. Click the **+** icon → **New repository**
3. Name it `paytrack`, set to **Private**, click **Create repository**
4. On the next page, click **uploading an existing file**
5. Drag this entire `paytrack` folder's contents into the upload area
   - ⚠️ Upload the **contents** of the folder, not the folder itself
   - You need: `src/`, `public/`, `package.json`, `netlify.toml`, `.gitignore`
6. Click **Commit changes**

---

### Step 2 — Connect to Netlify

1. Go to **netlify.com** and sign in with your GitHub account
2. Click **Add new site** → **Import an existing project**
3. Click **GitHub** and authorize Netlify
4. Select your **paytrack** repository
5. Netlify will auto-detect the settings — verify:
   - **Build command:** `npm run build`
   - **Publish directory:** `build`
6. Click **Deploy site**
7. Wait ~2 minutes for the build to finish
8. Netlify gives you a URL like `https://random-name-123.netlify.app`

---

### Step 3 — Optional: Custom domain

1. In Netlify → **Domain settings** → **Add custom domain**
2. Enter something like `paytrack.playmanakoa.org`
3. Follow the DNS instructions (takes ~10 minutes)

---

### Step 4 — Install on your phone

**iPhone:**
1. Open your Netlify URL in Safari
2. Tap the Share button → "Add to Home Screen"
3. Tap Add — PayTrack icon appears on your home screen

**Android:**
1. Open your Netlify URL in Chrome
2. Tap the three-dot menu → "Add to Home screen"
3. Tap Install

---

## Your admin PIN

Default PIN: **1234**

To change it, open `src/App.jsx` and find this line near the top:
```
const ADMIN_PIN = "1234";
```
Change `1234` to whatever you want, save, and push to GitHub. Netlify rebuilds automatically.

---

## Data storage

- All data saves to the browser's **localStorage** on the device you use
- Data is NOT shared between devices automatically
- For multi-device sync, ask your developer to add a backend (Supabase is free and easy)

---

## Google Drive receipts

The receipt upload feature requires a Google Cloud OAuth Client ID.
See Settings tab in the dashboard for setup instructions.

---

## Zeffy payment link

Go to **Settings** in the dashboard and paste your Zeffy form URL.
Find it in: Zeffy → your registration form → Share → Copy link
