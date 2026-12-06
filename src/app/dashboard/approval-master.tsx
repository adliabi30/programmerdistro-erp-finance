'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type UserAccess = {
  user_id: string;
  email: string;
  membership_role: 'admin' | 'finance' | 'viewer';
  status: 'active' | 'suspended';
  can_finance: boolean;
  can_check: boolean;
  can_approve: boolean;
  is_super_admin: boolean;
};
type Organization = { id: string; name: string };
type AccessDraft = Pick<UserAccess, 'membership_role' | 'status' | 'can_check' | 'can_approve'>;

export default function ApprovalMaster() {
  const [members, setMembers] = useState<UserAccess[]>([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [newUserOrganizationId, setNewUserOrganizationId] = useState('');
  const [drafts, setDrafts] = useState<Record<string, AccessDraft>>({});
  const [actorId, setActorId] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingUser, setSavingUser] = useState('');
  const [addingUser, setAddingUser] = useState(false);
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserCanCheck, setNewUserCanCheck] = useState(false);
  const [newUserCanApprove, setNewUserCanApprove] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (preferredOrganizationId?: string) => {
    setLoading(true);
    setErrorMessage('');
    if (!supabase) {
      setErrorMessage('Supabase belum dikonfigurasi.');
      setLoading(false);
      return;
    }
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) {
      setErrorMessage(authError?.message || 'Sesi login tidak ditemukan. Silakan masuk kembali.');
      setLoading(false);
      return;
    }
    setActorId(auth.user.id);
    const { data: contextRows, error: contextError } = await supabase.rpc('get_current_organization_admin_context');
    if (contextError) {
      setErrorMessage(`Gagal memeriksa organisasi aktif: ${contextError.message}`);
      setLoading(false);
      return;
    }
    const currentContext = Array.isArray(contextRows) ? contextRows[0] : null;
    const superAdmin = currentContext?.is_super_admin === true;
    const currentOrganizationId = typeof currentContext?.organization_id === 'string'
      ? currentContext.organization_id
      : '';
    setIsSuperAdmin(superAdmin);
    let organizationIdForMembers = currentOrganizationId;

    if (superAdmin) {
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
        setErrorMessage(error instanceof Error ? `Gagal memuat organisasi: ${error.message}` : 'Gagal memuat organisasi.');
        setLoading(false);
        return;
      }
      let result: { organizations?: Organization[]; error?: string };
      try {
        result = await response.json() as { organizations?: Organization[]; error?: string };
      } catch {
        setErrorMessage(`Server mengembalikan respons organisasi tidak valid (HTTP ${response.status}).`);
        setLoading(false);
        return;
      }
      if (!response.ok) {
        setErrorMessage(result.error || `Gagal memuat organisasi (HTTP ${response.status}).`);
        setLoading(false);
        return;
      }
      const organizationRows = result.organizations || [];
      setOrganizations(organizationRows);
      organizationIdForMembers = organizationRows.some(item => item.id === preferredOrganizationId)
        ? preferredOrganizationId || ''
        : organizationRows.some(item => item.id === currentOrganizationId)
          ? currentOrganizationId
          : organizationRows[0]?.id || '';
      setNewUserOrganizationId(organizationIdForMembers);
      if (!organizationIdForMembers) {
        setErrorMessage('Belum ada organisasi yang dapat dipilih untuk pengguna baru.');
        setMembers([]);
        setDrafts({});
        setLoading(false);
        return;
      }
    } else {
      setOrganizations([]);
      setNewUserOrganizationId('');
    }

    const { data, error } = superAdmin
      ? await supabase.rpc('get_admin_organization_user_access', {
        p_organization_id: organizationIdForMembers,
      })
      : await supabase.rpc('get_organization_user_access');
    if (error) {
      const migrationHint = superAdmin
        ? 'Pastikan migrasi 202612050016_admin_organization_members.sql sudah diterapkan.'
        : 'Pastikan migrasi master akses pengguna sudah diterapkan.';
      setErrorMessage(`Gagal memuat master pengguna: ${error.message}. ${migrationHint}`);
      setLoading(false);
      return;
    }
    const rows = (data || []) as UserAccess[];
    setMembers(rows);
    setDrafts(Object.fromEntries(rows.map(member => [member.user_id, {
      membership_role: member.membership_role,
      status: member.status,
      can_check: member.can_check,
      can_approve: member.can_approve,
    }])));
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  function hasChanges(member: UserAccess) {
    const draft = drafts[member.user_id];
    return draft && (
      draft.membership_role !== member.membership_role
      || draft.status !== member.status
      || draft.can_check !== member.can_check
      || draft.can_approve !== member.can_approve
    );
  }

  async function save(member: UserAccess) {
    const draft = drafts[member.user_id];
    if (!draft || !supabase || !hasChanges(member)) return;
    setSavingUser(member.user_id);
    setErrorMessage('');
    setNotice('');
    const { error } = isSuperAdmin
      ? await supabase.rpc('set_admin_organization_user_access', {
        p_organization_id: newUserOrganizationId,
        p_user_id: member.user_id,
        p_membership_role: draft.membership_role,
        p_status: draft.status,
        p_can_check: draft.can_check,
        p_can_approve: draft.can_approve,
      })
      : await supabase.rpc('set_organization_user_access', {
        p_user_id: member.user_id,
        p_membership_role: draft.membership_role,
        p_status: draft.status,
        p_can_check: draft.can_check,
        p_can_approve: draft.can_approve,
      });
    setSavingUser('');
    if (error) {
      setErrorMessage(`Gagal menyimpan akses ${member.email}: ${error.message}`);
      return;
    }
    setNotice(`Hak akses ${member.email} berhasil diperbarui.`);
    await load(isSuperAdmin ? newUserOrganizationId : undefined);
  }

  async function addUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage('');
    setNotice('');
    if (!supabase) {
      setErrorMessage('Supabase belum dikonfigurasi.');
      return;
    }
    const email = newUserEmail.trim().toLowerCase();
    if (!email) {
      setErrorMessage('Masukkan email pengguna.');
      return;
    }
    if (isSuperAdmin && !newUserOrganizationId) {
      setErrorMessage('Pilih organisasi tujuan sebelum menambahkan pengguna.');
      return;
    }
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session) {
      setErrorMessage(sessionError?.message || 'Sesi login tidak ditemukan. Silakan masuk kembali.');
      return;
    }
    setAddingUser(true);
    try {
      const response = await fetch('/api/super-admin/organizations', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email,
          role: 'finance',
          ...(isSuperAdmin ? { organization_id: newUserOrganizationId } : {}),
          can_check: newUserCanCheck,
          can_approve: newUserCanApprove,
        }),
      });
      const result = await response.json() as { error?: string; message?: string; invited?: boolean };
      if (!response.ok) {
        setErrorMessage(result.error || `Gagal menambahkan pengguna (HTTP ${response.status}).`);
        return;
      }
      setNewUserEmail('');
      setNewUserCanCheck(false);
      setNewUserCanApprove(false);
      setShowAddUser(false);
      setNotice(result.invited
        ? `Undangan Finance dikirim ke ${email}. Hak ${[
          newUserCanCheck ? 'Checker' : '',
          newUserCanApprove ? 'Approver' : '',
        ].filter(Boolean).join(' dan ') || 'Finance'} sudah ditetapkan untuk akun tersebut.`
        : result.message || `${email} berhasil ditambahkan sebagai Finance.`);
      await load(isSuperAdmin ? newUserOrganizationId : undefined);
    } catch (error) {
      setErrorMessage(error instanceof Error ? `Gagal menghubungi server: ${error.message}` : 'Gagal menghubungi server untuk menambahkan pengguna.');
    } finally {
      setAddingUser(false);
    }
  }

  const checkerCount = members.filter(member => member.status === 'active' && member.can_check && member.user_id !== actorId).length;
  const approverCount = members.filter(member => member.status === 'active' && member.can_approve && member.user_id !== actorId).length;
  const hasDistinctApprovalPair = members.some(checker =>
    checker.status === 'active' && checker.can_check && checker.user_id !== actorId
    && members.some(approver =>
      approver.status === 'active' && approver.can_approve
      && approver.user_id !== actorId && approver.user_id !== checker.user_id
    )
  );
  const activeCount = members.filter(member => member.status === 'active').length;

  if (loading) return <div className="content"><div className="panel module-empty">Memuat master pengguna…</div></div>;

  return <div className="content finance-workflow">
    <div className="page-heading">
      <div><p className="eyebrow">DATA MASTER · PENGGUNA &amp; AKSES</p><h1>Master Pengguna &amp; Hak Akses</h1>
        <p className="muted">Kelola status anggota, role organisasi, serta kewenangan checker dan approver.</p></div>
      <div className="workflow-actions">
        <button className="primary-btn compact" type="button" onClick={() => setShowAddUser(open => !open)} disabled={addingUser}>
          <Plus size={16}/>Tambah Pengguna
        </button>
        <button className="secondary-btn" type="button" onClick={() => void load()} disabled={Boolean(savingUser) || addingUser}>Muat ulang</button>
      </div>
    </div>
    {isSuperAdmin && <section className="panel workflow-panel">
      <div className="panel-head"><div><h2>Organisasi yang dikelola</h2><p>Daftar anggota dan tindakan pada halaman ini mengikuti organisasi yang dipilih.</p></div></div>
      <label>Organisasi
        <select
          value={newUserOrganizationId}
          onChange={event => void load(event.target.value)}
          disabled={Boolean(savingUser) || addingUser}
          required
        >
          <option value="">Pilih organisasi</option>
          {organizations.map(organization => <option value={organization.id} key={organization.id}>{organization.name} · {organization.id}</option>)}
        </select>
      </label>
    </section>}
    {showAddUser && <section className="panel workflow-panel">
      <div className="panel-head"><div><h2>Tambah pengguna</h2><p>Atur hak Finance, Checker, dan Approver sekarang. Hak persetujuan hanya dapat diberikan kepada pengguna aktif Finance/Admin.</p></div></div>
      <form className="workflow-form" onSubmit={addUser}>
        <label>Email pengguna<input type="email" autoComplete="email" value={newUserEmail} onChange={event => setNewUserEmail(event.target.value)} placeholder="nama@perusahaan.co.id" required/></label>
        <div className="workflow-actions">
          <label className="approval-master-checkbox" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <input type="checkbox" checked disabled style={{ width: 'auto', height: 'auto' }}/>Finance
          </label>
          <label className="approval-master-checkbox" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <input type="checkbox" checked={newUserCanCheck} onChange={event => setNewUserCanCheck(event.target.checked)} style={{ width: 'auto', height: 'auto' }}/>Checker
          </label>
          <label className="approval-master-checkbox" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <input type="checkbox" checked={newUserCanApprove} onChange={event => setNewUserCanApprove(event.target.checked)} style={{ width: 'auto', height: 'auto' }}/>Approver
          </label>
        </div>
        <div className="workflow-actions">
          <button className="primary-btn compact" type="submit" disabled={addingUser}>{addingUser ? 'Menambahkan…' : 'Tambah pengguna'}</button>
          <button className="secondary-btn" type="button" onClick={() => setShowAddUser(false)} disabled={addingUser}>Batal</button>
        </div>
      </form>
    </section>}
    <div className="setup-banner workflow-simulation-banner">
      <span><b>Role organisasi dan hak approval</b><small>Super Admin adalah role platform. Admin, Finance, dan Viewer adalah role organisasi; Checker dan Approver merupakan hak kerja tambahan untuk anggota aktif Admin atau Finance. Pengguna baru mendaftar sebagai Finance.</small></span>
    </div>
    {errorMessage && <div className="notice form-notice" role="alert">{errorMessage}</div>}
    {notice && <div className="workflow-success" role="status">{notice}</div>}
    <div className="metric-grid approval-master-metrics">
      <div className="metric-card"><div className="metric-label">Anggota aktif</div><div className="metric-value">{activeCount}</div><div className="metric-foot">Akses organisasi aktif</div></div>
      <div className="metric-card"><div className="metric-label">Checker aktif</div><div className="metric-value">{checkerCount}</div><div className="metric-foot">Tidak termasuk maker pada draftnya</div></div>
      <div className="metric-card"><div className="metric-label">Approver aktif</div><div className="metric-value">{approverCount}</div><div className="metric-foot">Tidak termasuk maker/checker pada draftnya</div></div>
    </div>
    {!hasDistinctApprovalPair && <div className="notice approval-master-warning" role="status">
      Draft dibuat oleh akun Anda, sehingga perlu dua anggota aktif lain yang berbeda: satu dengan hak Checker dan satu dengan hak Approver. Berikan hak tersebut saat menambahkan pengguna, atau aktifkan hak bagi anggota yang sudah ada.
    </div>}
    <section className="panel workflow-panel">
      <div className="panel-head"><div><h2>Daftar pengguna organisasi</h2><p>Akun yang ditangguhkan tidak dapat mengakses data organisasi maupun dipilih dalam alur persetujuan.</p></div><span className="module-record-count">{members.length} pengguna</span></div>
      <div className="table-wrap"><table><thead><tr><th>PENGGUNA</th><th>ROLE ORGANISASI</th><th>STATUS</th><th>CHECKER</th><th>APPROVER</th><th>AKSI</th></tr></thead><tbody>
        {members.length ? members.map(member => {
          const draft = drafts[member.user_id] || {
            membership_role: member.membership_role,
            status: member.status,
            can_check: member.can_check,
            can_approve: member.can_approve,
          };
          const canApprove = draft.status === 'active' && draft.membership_role !== 'viewer';
          const canEdit = member.user_id !== actorId || member.is_super_admin;
          const updateDraft = (change: Partial<AccessDraft>) => setDrafts(current => ({
            ...current,
            [member.user_id]: { ...draft, ...change },
          }));
          return <tr key={member.user_id}>
            <td><div>{member.email}</div>{member.is_super_admin && <span className="module-record-count">Super Admin</span>}</td>
            <td><select aria-label={`Role organisasi ${member.email}`} value={draft.membership_role} disabled={!canEdit} onChange={event => {
              const membership_role = event.target.value as AccessDraft['membership_role'];
              updateDraft({ membership_role, ...(membership_role === 'viewer' ? { can_check: false, can_approve: false } : {}) });
            }}>
              <option value="admin">Admin</option><option value="finance">Finance</option><option value="viewer">Viewer</option>
            </select></td>
            <td><select aria-label={`Status ${member.email}`} value={draft.status} disabled={!canEdit} onChange={event => {
              const status = event.target.value as AccessDraft['status'];
              updateDraft({ status, ...(status === 'suspended' ? { can_check: false, can_approve: false } : {}) });
            }}>
              <option value="active">Aktif</option><option value="suspended">Ditangguhkan</option>
            </select></td>
            <td><label className="approval-master-checkbox"><input type="checkbox" checked={draft.can_check} disabled={!canEdit || !canApprove} onChange={event => updateDraft({ can_check: event.target.checked })}/>Aktif</label></td>
            <td><label className="approval-master-checkbox"><input type="checkbox" checked={draft.can_approve} disabled={!canEdit || !canApprove} onChange={event => updateDraft({ can_approve: event.target.checked })}/>Aktif</label></td>
            <td><button type="button" className="primary-btn compact" disabled={!canEdit || !hasChanges(member) || savingUser === member.user_id} onClick={() => void save(member)}>{savingUser === member.user_id ? 'Menyimpan…' : 'Simpan'}</button></td>
          </tr>;
        }) : <tr><td className="module-empty" colSpan={6}>Belum ada pengguna pada organisasi ini.</td></tr>}
      </tbody></table></div>
    </section>
  </div>;
}
