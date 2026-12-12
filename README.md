# SIGAP — MAGMA Backend API (Standalone)

Backend Express terpisah untuk aplikasi **SIGAP (MAGMA API Hackathon 2026)**.
Seluruh autentikasi `App ID` & `Secret Key`, token Bearer, cache, dan polling notifikasi dijalankan di server ini agar kredensial tidak pernah terekspos ke frontend.

## Konfigurasi `.env`

Salin `.env.example` menjadi `.env` (jangan pernah commit `.env` atau folder `data/`):

```env
PORT=4000
MAGMA_UPSTREAM_BASE=https://vsi.esdm.go.id/data
MAGMA_APP_ID=...
MAGMA_SECRET_KEY=...
CACHE_TTL_SHORT=60
CACHE_TTL_MEDIUM=300
CACHE_TTL_LONG=3600
POLL_INTERVAL_SECONDS=120
```

## Menjalankan Secara Terpisah

```bash
npm install
npm start
```

Entry point `npm start` (`node src/server.js`) maupun `node server.js` sama-sama menjalankan server pada `PORT` (default `4000`).

## Aturan Keamanan yang Diterapkan

- Login `POST /api/login/stakeholder` dijalankan dari server backend dan dibatasi maksimal 1 permintaan/jam per pasangan kredensial.
- Token Bearer disimpan pada server (`data/store.json`, diabaikan `.gitignore`) dan dipakai ulang.
- Respons API di-cache di memori serta snapshot terakhir disimpan di `data/last-known.json`.
- Polling notifikasi minimal setiap 30 detik (default 120 detik).
