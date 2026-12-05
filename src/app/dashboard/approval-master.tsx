'use client';

import { useCallback, useEffect, useState } from 'react';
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
type AccessDraft = Pick<UserAccess, 'membership_role' | 'status' | 'can_check' | 'can_approve'>;

export default function ApprovalMaster() {
  const [members, setMembers] = useState<UserAccess[]>([]);
  const [drafts, setDrafts] = useState<Record<string, AccessDraft>>({});
  const [actorId, setActorId] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingUser, setSavingUser] = useState('');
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
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) {
      setErrorMessage(authError?.message || 'Sesi login tidak ditemukan. Silakan masuk kembali.');
      setLoading(false);
      return;
    }
    setActorId(auth.user.id);
    const { data, error } = await supabase.rpc('get_organization_user_access');
    if (error) {
      setErrorMessage(`Gagal memuat master pengguna: ${error.message}. Pastikan migrasi master akses pengguna sudah diterapkan.`);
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
    const { error } = await supabase.rpc('set_organization_user_access', {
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
    await load();
  }

  const checkerCount = members.filter(member => member.status === 'active' && member.can_check).length;
  const approverCount = members.filter(member => member.status === 'active' && member.can_approve).length;
  const activeCount = members.filter(member => member.status === 'active').length;

  if (loading) return <div className="content"><div className="panel module-empty">Memuat master pengguna…</div></div>;

  return <div className="content finance-workflow">
    <div className="page-heading">
      <div><p className="eyebrow">DATA MASTER · PENGGUNA &amp; AKSES</p><h1>Master Pengguna &amp; Hak Akses</h1>
        <p className="muted">Kelola status anggota, role organisasi, serta kewenangan checker dan approver.</p></div>
      <button className="secondary-btn" onClick={() => void load()} disabled={Boolean(savingUser)}>Muat ulang</button>
    </div>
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
    {(checkerCount === 0 || approverCount === 0) && <div className="notice approval-master-warning" role="status">
      Aktifkan setidaknya satu checker dan satu approver. Satu draft memerlukan maker, checker, dan approver yang berbeda.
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
