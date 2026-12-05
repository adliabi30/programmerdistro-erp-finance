'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import { isConfigured, supabase } from '@/lib/supabase';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMessage('');
    if (!supabase) { setMessage('Hubungkan Supabase terlebih dahulu melalui environment variables.'); return; }
    setBusy(true);
    const result = mode === 'login'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (result.error) { setMessage(result.error.message); return; }
    if (mode === 'signup' && !result.data.session) { setMessage('Cek email untuk mengonfirmasi akun, lalu masuk.'); return; }
    router.replace('/dashboard'); router.refresh();
  }

  return <main className="login-shell">
    <section className="login-brand"><div className="brand-mark"><Image src="/brand-logo.png" alt="ERP Finance by Programmerdistro" width={50} height={50} priority/></div><span>Neraca</span><div className="brand-copy"><p className="eyebrow">FINANCE WORKSPACE</p><h1>Keuangan yang rapi.<br/>Keputusan yang yakin.</h1><p>Fondasi ERP Finance yang menyatukan jurnal, buku besar, dan laporan dalam satu alur.</p></div><div className="brand-foot">PROGRAMMERDISTRO <span>•</span> FINANCE MVP</div></section>
    <section className="login-panel"><div className="login-card"><div className="mobile-brand"><div className="brand-mark"><Image src="/brand-logo.png" alt="" width={38} height={38}/></div><span>Neraca</span></div><p className="eyebrow">SELAMAT DATANG</p><h2>{mode === 'login' ? 'Masuk ke workspace' : 'Buat akun baru'}</h2><p className="muted">Kelola operasional keuangan dengan kontrol yang jelas.</p>
      <form onSubmit={submit} className="login-form"><label>Email kerja<input type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="nama@perusahaan.com" required/></label><label>Kata sandi<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} value={password} onChange={e=>setPassword(e.target.value)} placeholder="Minimal 8 karakter" required/></label>{message && <div className="notice">{message}</div>}<button className="primary-btn" disabled={busy}>{busy ? 'Memproses…' : mode === 'login' ? 'Masuk' : 'Buat akun'}<ArrowRight size={17}/></button></form>
      <div className="switch-auth">{mode === 'login' ? 'Belum punya akun?' : 'Sudah punya akun?'} <button onClick={()=>{setMode(mode === 'login' ? 'signup' : 'login');setMessage('')}}>{mode === 'login' ? 'Daftar' : 'Masuk'}</button></div><div className="secure-note"><LockKeyhole size={14}/>{isConfigured ? 'Koneksi aman dan terenkripsi' : 'Setup database dibutuhkan untuk mulai'}</div></div></section>
  </main>;
}
