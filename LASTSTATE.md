# Status terakhir — A-0002-git-sports-guntar

## 2026-12-19 18:54 — Server MCP /api/mcp live dengan 9 tool

**Konteks:** Dasbor kebugaran Garmin pribadi Pak Guntar (Vercel + PostgreSQL). Sesi ini memperbaiki dan memperluas server MCP read-only agar claude.ai bisa membaca data yang tampil di dasbor.

**Posisi terakhir:** Semua perubahan sudah di-commit, di-push, dan di-deploy ke production lewat `scripts/deploy_prod.sh`. Terakhir `ABOUT.md` dibuat (`48afa6d`). Tidak ada pekerjaan setengah jalan.

**Sudah selesai (sesi ini):**
- `api/mcp.js` di-commit (`d298b2f`). Sebelumnya untracked, sehingga build production dari git tidak memilikinya dan `/api/mcp` 404 (konektor claude.ai gagal tersambung).
- Enam tool baru (`6d52b06`): `list_performance_metrics`, `get_performance_metrics`, `get_performance_summary`, `get_running_economy`, `get_best_efforts`, `get_ai_insights`. Total 9 tool. Diuji lokal terhadap DB nyata; `tools/list` dan `get_performance_metrics` diuji di production.
- `weight_kg` diblokir di MCP; `CLAUDE.md` (tabel API) dan `ABOUT.md` diperbarui.

**Belum selesai / setengah jalan:**
- Konektor claude.ai belum disambung ulang oleh pengguna, jadi enam tool baru belum terlihat di sana (belum diverifikasi dari sisi claude.ai).
- Fitness age tidak tersedia: tidak ada metrik di DB dan `fitnessAge` null di data VO2max Garmin. `get_fitnessage_data` belum dicoba karena token Garmin lokal kedaluwarsa.
- Enam tool baru belum diuji satu per satu di production, hanya lokal.

**Langkah berikutnya:**
1. Pengguna memutus lalu menyambung ulang konektor "Git-sports-guntar MCP" di claude.ai (URL `https://git-sports-guntar.vercel.app/api/mcp`), lalu coba tanya metrik performance.
2. Bila fitness age penting: jalankan `.venv/bin/python scripts/garmin_login_local.py`, lalu coba `get_fitnessage_data`.
3. Opsional: tambah Coaching (Execution Score, dibaca dari `activities.json`, bukan DB) ke MCP.

**Menunggu keputusan pengguna:**
- Apakah Body, Map, dan Coaching perlu masuk MCP? Body dan Map butuh auth (`APP_AUTH_TOKEN`), padahal konektor kustom claude.ai belum tentu bisa mengirim header; alternatif endpoint privat dengan token di URL. Rekomendasi: tunda.

**Catatan penting / jebakan:**
- Berkas baru di `api/` harus di-commit sebelum deploy; deploy harian dibangun dari git.
- Deploy manual hanya lewat `bash scripts/deploy_prod.sh`, bukan `vercel deploy --prod`.
- MCP publik tanpa login: jangan tambahkan berat badan, tekanan darah, GPS, journal, atau todos.
- Laporan AI terbaru di DB bertanggal 2026-08-31 (dibuat sesuai permintaan dari Analytics).
- Apakah push ke `main` otomatis men-deploy di Vercel (belum diverifikasi).

**Berkas & lokasi kunci:**
- `api/mcp.js` — server MCP (JSON-RPC lewat POST, 9 tool)
- `ABOUT.md` — fakta stabil proyek
- `CLAUDE.md` — arsitektur, tabel API, jebakan
- `scripts/deploy_prod.sh` — deploy production
- `.claude/handover/` — berkas lama, untracked, tidak disentuh

**Status penyimpanan:** git: branch `main`, 1 entri belum di-commit (`.claude/handover/`, bukan pekerjaan sesi ini), 0 commit belum di-push.

**Untuk melanjutkan, tempel ini:** "Baca ABOUT.md dan LASTSTATE.md. Konektor MCP sudah saya sambung ulang; uji tool performance, lalu bahas apakah Body/Map/Coaching perlu masuk MCP."
