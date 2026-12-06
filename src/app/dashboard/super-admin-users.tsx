'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Organization = { id: string; name: string };
type ApiResult = { organizations?: Organization[]; error?: string; message?: string; invited?: boolean };

export default function SuperAdminUsers() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'finance'>('finance');
  const [canCheck, setCanCheck] = useState(false);
  const [canApprove, setCanApprove] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [notice, setNotice] = useState('');

  const loadOrganizations = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    if (!supabase) {
      setErrorMessage('Supabase belum dikonfigurasi.');
      setLoading(false);
      return;
    }
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setErrorMessage(sessionError?.message || 'Sesi login tidak ditemukan. Silakan masuk kembali.');
      setLoading(false);
      return;
    }
    let response: Response;
    try {
      response = await fetch('/api/super-admin/organizations', {
        headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
        cache: 'no-store',
      });
    } catch (error) {
      setErrorMessage(error instanceof Error ? `Gagal menghubungi server: ${error.message}` : 'Gagal menghubungi server super admin.');
      setLoading(false);
      return;
    }
    let result: ApiResult;
    try {
      result = await response.json() as ApiResult;
    } catch {
      setErrorMessage(`Server mengembalikan respons tidak valid (HTTP ${response.status}).`);
      setLoading(false);
      return;
    }
    if (!response.ok) {
      setErrorMessage(result.error || `Gagal memuat organisasi (HTTP ${response.status}).`);
      setLoading(false);
      return;
    }
    const rows = result.organizations || [];
    setOrganizations(rows);
    setOrganizationId(current => rows.some(item => item.id === current) ? current : rows[0]?.id || '');
    setLoading(false);
  }, []);

  useEffect(() => { void loadOrganizations(); }, [loadOrganizations]);

  async function addUser(event: React.FormEvent) {
    event.preventDefault();
    setErrorMessage('');
    setNotice('');
    if (!organizationId || !email.trim()) {
      setErrorMessage('Pilih organisasi dan isi email pengguna.');
      return;
    }
    if (!supabase) {
      setErrorMessage('Supabase belum dikonfigurasi.');
      return;
    }
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setErrorMessage(sessionError?.message || 'Sesi login tidak ditemukan. Silakan masuk kembali.');
      return;
    }
    setSaving(true);
    let response: Response;
    try {
      response = await fetch('/api/super-admin/organizations', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          organization_id: organizationId,
          email: email.trim(),
          role,
          can_check: canCheck,
          can_approve: canApprove,
        }),
      });
    } catch (error) {
      setSaving(false);
      setErrorMessage(error instanceof Error ? `Gagal menghubungi server: ${error.message}` : 'Gagal menghubungi server super admin.');
      return;
    }
    let result: ApiResult;
    try {
      result = await response.json() as ApiResult;
    } catch {
      setSaving(false);
      setErrorMessage(`Server mengembalikan respons tidak valid (HTTP ${response.status}).`);
      return;
    }
    setSaving(false);
    if (!response.ok) {
      setErrorMessage(result.error || `Gagal menambahkan user (HTTP ${response.status}).`);
      return;
    }
    setNotice(result.message || 'Role pengguna berhasil disimpan.');
    setEmail('');
    setCanCheck(false);
    setCanApprove(false);
  }

  if (loading) return <div className="content"><div className="panel module-empty">Memeriksa akses dan memuat organisasi…</div></div>;

  return <div className="content finance-workflow">
    <div className="page-heading">
      <div><p className="eyebrow">AKSES PLATFORM · SUPER ADMIN</p><h1>Tambah Pengguna</h1>
        <p className="muted">Undang pengguna dan tetapkan role organisasi sebagai admin atau finance.</p></div>
      <button className="secondary-btn" type="button" onClick={() => void loadOrganizations()} disabled={saving}>Muat ulang</button>
    </div>
    <div className="setup-banner workflow-simulation-banner">
      <span><b>Akses terbatas</b><small>Menu ini hanya tersedia untuk akun dengan role platform Super Admin aktif. Pengguna baru menerima undangan Supabase Auth; pengguna yang sudah terdaftar langsung ditambahkan atau diperbarui pada organisasi pilihan.</small></span>
    </div>
    {errorMessage && <div className="notice form-notice" role="alert">{errorMessage}</div>}
    {notice && <div className="workflow-success" role="status">{notice}</div>}
    <section className="panel workflow-panel super-admin-form-panel">
      <div className="panel-head"><div><h2>Tambahkan anggota organisasi</h2><p>Role berlaku hanya pada organisasi yang dipilih.</p></div></div>
      {organizations.length ? <form className="workflow-form super-admin-user-form" onSubmit={addUser}>
        <label>Organisasi<select value={organizationId} onChange={event => setOrganizationId(event.target.value)} required>
          <option value="">Pilih organisasi</option>
          {organizations.map(organization => <option value={organization.id} key={organization.id}>{organization.name} · {organization.id}</option>)}
        </select></label>
        <label>Email pengguna<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="nama@perusahaan.co.id" required/></label>
        <label>Role organisasi<select value={role} onChange={event => setRole(event.target.value as 'admin' | 'finance')}><option value="finance">Finance</option><option value="admin">Admin</option></select></label>
        <div className="workflow-actions">
          <label className="approval-master-checkbox" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <input type="checkbox" checked={canCheck} onChange={event => setCanCheck(event.target.checked)} style={{ width: 'auto', height: 'auto' }}/>Checker
          </label>
          <label className="approval-master-checkbox" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <input type="checkbox" checked={canApprove} onChange={event => setCanApprove(event.target.checked)} style={{ width: 'auto', height: 'auto' }}/>Approver
          </label>
        </div>
        <div className="workflow-actions"><button className="primary-btn compact" disabled={saving}>{saving ? 'Menyimpan…' : 'Undang / tambahkan user'}</button></div>
      </form> : <div className="workflow-empty">Belum ada organisasi yang dapat dikelola.</div>}
    </section>
  </div>;
}
