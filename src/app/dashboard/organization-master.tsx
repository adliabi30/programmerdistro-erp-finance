'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Organization = {
  id: string;
  name: string;
  status: 'active' | 'archived';
  created_at: string;
};
type ApiResult = {
  organizations?: Organization[];
  organization?: Organization;
  error?: string;
};

export default function OrganizationMaster() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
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
      response = await fetch('/api/super-admin/organization-master', {
        headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
        cache: 'no-store',
      });
    } catch (error) {
      setErrorMessage(error instanceof Error ? `Gagal memuat organisasi: ${error.message}` : 'Gagal memuat organisasi.');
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
    setOrganizations(result.organizations || []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function saveOrganization(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage('');
    setNotice('');
    if (!supabase) {
      setErrorMessage('Supabase belum dikonfigurasi.');
      return;
    }
    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      setErrorMessage('Nama organisasi harus terdiri dari 2 sampai 120 karakter.');
      return;
    }
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setErrorMessage(sessionError?.message || 'Sesi login tidak ditemukan. Silakan masuk kembali.');
      return;
    }
    setSavingId(editingId || 'new');
    let response: Response;
    try {
      response = await fetch('/api/super-admin/organization-master', {
        method: editingId ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(editingId ? { id: editingId, name: trimmedName } : { name: trimmedName }),
      });
    } catch (error) {
      setSavingId('');
      setErrorMessage(error instanceof Error ? `Gagal menyimpan organisasi: ${error.message}` : 'Gagal menyimpan organisasi.');
      return;
    }
    let result: ApiResult;
    try {
      result = await response.json() as ApiResult;
    } catch {
      setSavingId('');
      setErrorMessage(`Server mengembalikan respons tidak valid (HTTP ${response.status}).`);
      return;
    }
    setSavingId('');
    if (!response.ok) {
      setErrorMessage(result.error || `Gagal menyimpan organisasi (HTTP ${response.status}).`);
      return;
    }
    setNotice(editingId ? 'Nama organisasi berhasil diperbarui.' : 'Organisasi berhasil dibuat dengan CoA awal.');
    setName('');
    setEditingId('');
    await load();
  }

  async function changeStatus(organization: Organization) {
    const nextStatus = organization.status === 'active' ? 'archived' : 'active';
    if (nextStatus === 'archived' && !window.confirm(
      `Arsipkan organisasi "${organization.name}"? Riwayat tetap bisa dibaca, tetapi perubahan data baru diblokir sampai organisasi dipulihkan.`,
    )) return;
    setErrorMessage('');
    setNotice('');
    if (!supabase) {
      setErrorMessage('Supabase belum dikonfigurasi.');
      return;
    }
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setErrorMessage(sessionError?.message || 'Sesi login tidak ditemukan. Silakan masuk kembali.');
      return;
    }
    setSavingId(organization.id);
    let response: Response;
    try {
      response = await fetch('/api/super-admin/organization-master', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: organization.id, status: nextStatus }),
      });
    } catch (error) {
      setSavingId('');
      setErrorMessage(error instanceof Error ? `Gagal mengubah status organisasi: ${error.message}` : 'Gagal mengubah status organisasi.');
      return;
    }
    let result: ApiResult;
    try {
      result = await response.json() as ApiResult;
    } catch {
      setSavingId('');
      setErrorMessage(`Server mengembalikan respons tidak valid (HTTP ${response.status}).`);
      return;
    }
    setSavingId('');
    if (!response.ok) {
      setErrorMessage(result.error || `Gagal mengubah status organisasi (HTTP ${response.status}).`);
      return;
    }
    setNotice(nextStatus === 'archived' ? 'Organisasi diarsipkan. Data tetap tersimpan.' : 'Organisasi berhasil dipulihkan.');
    await load();
  }

  function editOrganization(organization: Organization) {
    setEditingId(organization.id);
    setName(organization.name);
    setErrorMessage('');
    setNotice('');
  }

  function cancelEdit() {
    setEditingId('');
    setName('');
    setErrorMessage('');
  }

  return <div className="content finance-workflow">
    <div className="page-heading">
      <div><p className="eyebrow">DATA MASTER · SUPER ADMIN</p><h1>Organisasi</h1>
        <p className="muted">Buat dan kelola organisasi tanpa menghapus riwayat keuangannya.</p></div>
      <button className="secondary-btn" type="button" onClick={() => void load()} disabled={loading || Boolean(savingId)}>Muat ulang</button>
    </div>
    <div className="setup-banner workflow-simulation-banner">
      <span><b>Arsip aman</b><small>Organisasi yang diarsipkan tetap dapat dibaca, tetapi perubahan data baru diblokir dan organisasi tidak tampil saat mengundang pengguna. Data keuangan tidak dihapus; organisasi dapat dipulihkan kapan saja.</small></span>
    </div>
    {errorMessage && <div className="notice form-notice" role="alert">{errorMessage}</div>}
    {notice && <div className="workflow-success" role="status">{notice}</div>}
    <section className="panel workflow-panel">
      <div className="panel-head"><div><h2>{editingId ? 'Ubah nama organisasi' : 'Buat organisasi'}</h2>
        <p>{editingId ? 'Perubahan nama tidak mengubah data keuangan.' : 'Bagan akun awal akan dibuat otomatis. Tambahkan Admin melalui menu Tambah Pengguna setelah organisasi dibuat.'}</p></div></div>
      <form className="workflow-form" onSubmit={saveOrganization}>
        <label>Nama organisasi<input value={name} onChange={event => setName(event.target.value)} minLength={2} maxLength={120} required placeholder="Contoh: PT Neraca Sejahtera"/></label>
        <div className="workflow-actions">
          <button className="primary-btn compact" type="submit" disabled={Boolean(savingId)}>{savingId ? 'Menyimpan…' : editingId ? 'Simpan perubahan' : 'Buat organisasi'}</button>
          {editingId && <button className="secondary-btn" type="button" onClick={cancelEdit} disabled={Boolean(savingId)}>Batal</button>}
        </div>
      </form>
    </section>
    <section className="panel workflow-panel">
      <div className="panel-head"><div><h2>Daftar organisasi</h2><p>{organizations.length} organisasi · Arsip dapat dipulihkan.</p></div></div>
      <div className="table-wrap">
        <table><thead><tr><th>ORGANISASI</th><th>ID</th><th>STATUS</th><th>DIBUAT</th><th>AKSI</th></tr></thead>
          <tbody>{loading ? <tr><td colSpan={5} className="empty">Memuat organisasi…</td></tr>
            : organizations.length ? organizations.map(organization => <tr key={organization.id}>
              <td>{organization.name}</td>
              <td className="journal-id">{organization.id}</td>
              <td><span className={`badge${organization.status === 'archived' ? ' reversed' : ''}`}><i/>{organization.status === 'active' ? 'Aktif' : 'Diarsipkan'}</span></td>
              <td>{new Date(organization.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
              <td><div className="panel-actions">
                <button className="secondary-btn compact" type="button" onClick={() => editOrganization(organization)} disabled={Boolean(savingId)}>Ubah</button>
                <button className="secondary-btn compact" type="button" onClick={() => void changeStatus(organization)} disabled={Boolean(savingId)}>
                  {savingId === organization.id ? 'Menyimpan…' : organization.status === 'active' ? 'Arsipkan' : 'Pulihkan'}
                </button>
              </div></td>
            </tr>) : <tr><td colSpan={5} className="empty">Belum ada organisasi. Buat organisasi pertama di formulir atas.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  </div>;
}
