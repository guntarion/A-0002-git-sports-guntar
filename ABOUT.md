# ABOUT — git-sports-guntar (Garmin Git)

> Fakta stabil untuk sesi Claude lain. Posisi kerja yang bergerak ada di `LASTSTATE.md` (belum ada; buat dengan `/wrapup-create`). Terakhir diverifikasi: 2026-12-19, commit `6d52b06`, branch `main`.

## 1. Identitas
- Dasbor kebugaran pribadi Pak Guntar: aktivitas Garmin disinkronkan menjadi heatmap ala GitHub, analitik lari, AI Coach, metrik sains olahraga (Performance, Wellness, Body, Coaching), peta sesi, jurnal, dan todo. Sejak 2026-12 juga ada server MCP agar claude.ai bisa membaca datanya.
- Repo: https://github.com/guntarion/A-0002-git-sports-guntar (fork dari `aspain/git-sweaty`). Folder lokal: `/home/guntar/codes/A-PRIBADI/health-program/A-0002-git-sports-guntar`.
- Python 3.11+ (ETL), JS vanilla tanpa build (frontend), Node ESM serverless (`api/`), PostgreSQL. Status: produksi.

## 2. Peran dan batas
- **Dikerjakan di proyek ini:** ETL Garmin ke PostgreSQL, situs statis + API di Vercel, server MCP `/api/mcp`.
- **Bukan bagian proyek ini:** Strava (hanya konektor claude.ai terpisah), Garmin Connect itu sendiri, model AI Qwen (dipanggil lewat API).
- Proyek saudara: tidak ada yang tercatat.

## 3. Alamat dan lingkungan
| Lingkungan | Alamat | Hosting | Data | Catatan |
|---|---|---|---|---|
| Produksi | https://git-sports-guntar.vercel.app | Vercel | PostgreSQL di VPS | `/` dan `/api/performance` 200 pada 2026-12-19 |
| MCP | https://git-sports-guntar.vercel.app/api/mcp | Vercel | tabel yang sama | Hanya POST (GET memberi 405); publik tanpa login; read-only |
| Lokal | `bash scripts/dev_dashboard.sh --port 4180` | mesin ini | `.env` | |
| GitHub Pages | dinonaktifkan | — | — | Jangan dihidupkan lagi |

Variabel lingkungan (tanpa nilai): GitHub Actions `GARMIN_TOKENS_B64`, `DATABASE_URL`, `QWEN_API_KEY`, `VERCEL_TOKEN`; Vercel `DATABASE_URL`, `APP_AUTH_TOKEN`, `PGSSL`, `QWEN_ENDPOINT`, `QWEN_MODEL`; lokal `.env` (root repo, bukan `site/`) dan `config.local.yaml` (kredensial Garmin, tidak di git).

## 4. Titik integrasi
- Garmin Connect, lewat pustaka `garminconnect`: aktif. Token lokal `.garmin_token_store` kedaluwarsa per 2026-12-19; perbarui dengan `scripts/garmin_login_local.py`. Sync harian di GitHub Actions memakai secret `GARMIN_TOKENS_B64`.
- GitHub Actions "Sync Heatmaps" (harian 02:00 UTC): ETL, simpan ke branch `dashboard-data`, deploy ke Vercel.
- claude.ai, lewat konektor kustom "Git-sports-guntar MCP" ke `/api/mcp`: aktif sejak 2026-12-19. Setelah daftar tool berubah, konektor harus diputus lalu disambung ulang.
- Qwen (AI Coach), hanya atas permintaan dari halaman Analytics.

## 5. Keputusan tetap
- Hosting di Vercel + PostgreSQL, GitHub Pages ditutup, karena fitur jurnal/todo/performa butuh database.
- Data Body (berat, tekanan darah), GPS, jurnal, dan todo tidak boleh publik: hanya lewat endpoint ber-auth (`/api/body`, `/api/locations`, `/api/journal`, `/api/todos`). Karena itu MCP (tanpa auth) tidak memuatnya. Menambahkannya butuh keputusan baru tentang cara autentikasi.
- Deploy manual selalu lewat `bash scripts/deploy_prod.sh`, bukan `vercel deploy --prod`.
- `vo2max_ref` di `config.yaml` tetap beku.
- Panggilan AI hanya on-demand (daftar harian tidak memanggil Qwen).
- Dari pengguna, 2026-12-19: MCP mencakup aktivitas, performance, running economy, best efforts, dan laporan AI; Body, Map, Coaching ditunda.

## 6. Kepemilikan dan ketentuan kontrak (ringkas)
- Proyek pribadi Pak Guntar; tidak ada kontrak klien.

## 7. Cara mengoperasikan
- Pipeline: `.venv/bin/python scripts/run_pipeline.py` dari root repo (`--skip-sync` untuk memakai cache). Tes: `cd scripts && ../.venv/bin/python -m pytest ../tests/ -v`; baseline "9 failed, 254 passed".
- Berkas baru di `api/` harus di-commit sebelum deploy. Deploy harian dibangun dari git, jadi berkas untracked membuat endpoint 404 (pernah terjadi pada `api/mcp.js`).
- Navigasi hanya di `site/nav.js`. Tabel API dan skema DB ada di `CLAUDE.md`.
- Fitness age tidak tersedia: `fitnessAge` null di data Garmin akun ini (get_fitnessage_data belum dicoba karena token kedaluwarsa).
- Apakah push ke `main` otomatis men-deploy di Vercel (belum diverifikasi); deploy yang terbukti bekerja adalah `scripts/deploy_prod.sh`.

## 8. Menunggu pihak luar
- Tidak ada.

## 9. Dokumen rujukan
- `CLAUDE.md` — arsitektur, API, tabel, jebakan (di repo)
- `docs/performance-metrics.md`, `docs/body-metrics.md`, `docs/architecture.md`, `docs/ai-insights.md` (di repo)
- `CHANGELOG.md` — riwayat perubahan (di repo)

## Riwayat perubahan
- 2026-12-19 — ABOUT.md dibuat pertama kali; mencakup server MCP dan keputusan cakupannya.
