const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!projectUrl || !publicKey) {
  console.error('Supabase belum dikonfigurasi. Isi NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY di .env.local.');
  process.exit(1);
}

if (publicKey.startsWith('sb_secret_')) {
  console.error('Key rahasia terdeteksi. Gunakan anon/publishable key; jangan gunakan service_role atau secret key.');
  process.exit(1);
}

const jwtPayload = publicKey.split('.')[1];
if (jwtPayload) {
  try {
    const claims = JSON.parse(Buffer.from(jwtPayload, 'base64url').toString('utf8'));
    if (claims.role === 'service_role') {
      console.error('Key service_role tidak boleh digunakan. Ganti dengan anon/publishable key.');
      process.exit(1);
    }
  } catch {
    console.error('Format key Supabase tidak valid.');
    process.exit(1);
  }
}

let endpoint;
try {
  endpoint = new URL('/rest/v1/organizations?select=id&limit=1', projectUrl);
  if (!['https:', 'http:'].includes(endpoint.protocol)) throw new Error('Unsupported protocol');
} catch {
  console.error('NEXT_PUBLIC_SUPABASE_URL bukan URL yang valid.');
  process.exit(1);
}

const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 10000);

try {
  const response = await fetch(endpoint, {
    headers: {
      apikey: publicKey,
      Accept: 'application/json',
    },
    signal: controller.signal,
  });

  if (response.status === 401) {
    let errorCode = '';
    try {
      const body = await response.json();
      errorCode = typeof body.code === 'string' ? body.code : '';
    } catch {
      errorCode = '';
    }

    if (errorCode === '42501') {
      console.log('Koneksi Supabase REST: BERHASIL (HTTP 401 dari database).');
      console.log('API key diterima; akses anonim ke organizations ditolak oleh izin/RLS, sesuai harapan.');
    } else {
      console.error(`Supabase REST merespons HTTP 401${errorCode ? ` (${errorCode})` : ''}. Periksa anon/publishable key dan kecocokannya dengan URL proyek.`);
      process.exitCode = 1;
    }
  } else if (!response.ok) {
    console.error(`Supabase REST merespons HTTP ${response.status}. Periksa URL, anon/publishable key, dan migrasi database.`);
    process.exitCode = 1;
  } else {
    const rows = await response.json();
    if (!Array.isArray(rows)) {
      console.error('Supabase merespons, tetapi hasil endpoint organizations bukan daftar data yang diharapkan.');
      process.exitCode = 1;
    } else if (rows.length > 0) {
      console.error('Koneksi berhasil, tetapi organisasi terlihat tanpa sesi login. Periksa kembali kebijakan RLS sebelum melanjutkan.');
      process.exitCode = 1;
    } else {
      console.log('Koneksi Supabase REST: BERHASIL (HTTP 200).');
      console.log('Tabel organizations tersedia; RLS tidak membocorkan baris kepada klien anonim.');
    }
  }
} catch (error) {
  console.error(error instanceof Error && error.name === 'AbortError'
    ? 'Koneksi Supabase melewati batas waktu 10 detik.'
    : 'Gagal menghubungi Supabase. Periksa koneksi jaringan dan URL proyek.');
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
}
