'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type ApprovalMember = {
  user_id: string;
  email: string;
  role: 'admin' | 'finance';
  can_check: boolean;
  can_approve: boolean;
};
type AssignmentDraft = { can_check: boolean; can_approve: boolean };

export default function ApprovalMaster() {
  const [members, setMembers] = useState<ApprovalMember[]>([]);
  const [drafts, setDrafts] = useState<Record<string, AssignmentDraft>>({});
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
    const { data, error } = await supabase.rpc('get_finance_approval_members');
    if (error) {
      setErrorMessage(`Gagal memuat master approval: ${error.message}. Pastikan migrasi approval master sudah diterapkan.`);
      setLoading(false);
      return;
    }
    const rows = (data || []) as ApprovalMember[];
    setMembers(rows);
    setDrafts(Object.fromEntries(rows.map(member => [member.user_id, {
      can_check: member.can_check,
      can_approve: member.can_approve,
    }])));
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  function hasChanges(member: ApprovalMember) {
    const draft = drafts[member.user_id];
    return draft && (draft.can_check !== member.can_check || draft.can_approve !== member.can_approve);
  }

  async function save(member: ApprovalMember) {
    const draft = drafts[member.user_id];
    if (!draft || !supabase || !hasChanges(member)) return;
    if (!window.confirm(`Simpan hak approval untuk ${member.email}?`)) return;
    setSavingUser(member.user_id);
    setErrorMessage('');
    setNotice('');
    const { error } = await supabase.rpc('set_finance_approval_assignment', {
      p_user_id: member.user_id,
      p_can_check: draft.can_check,
      p_can_approve: draft.can_approve,
    });
    setSavingUser('');
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setNotice(`Master approval untuk ${member.email} berhasil diperbarui.`);
    await load();
  }

  const checkerCount = members.filter(member => member.can_check).length;
  const approverCount = members.filter(member => member.can_approve).length;

  if (loading) return <div className="content"><div className="panel module-empty">Memuat master approval…</div></div>;

  return <div className="content finance-workflow">
    <div className="page-heading">
      <div><p className="eyebrow">DATA MASTER · AKSES APPROVAL</p><h1>Master Checker &amp; Approver</h1>
        <p className="muted">Tentukan anggota admin/finance yang boleh memeriksa atau menyetujui jurnal di organisasi ini.</p></div>
      <button className="secondary-btn" onClick={() => void load()} disabled={Boolean(savingUser)}>Muat ulang</button>
    </div>
    <div className="setup-banner workflow-simulation-banner">
      <span><b>Anggota organisasi</b><small>Master ini hanya mengatur anggota admin/finance yang sudah terdaftar. Untuk menambah pengguna baru, undang lewat Supabase Auth lalu tambahkan ke organisasi sebagai anggota finance/admin; jangan masukkan akun yang belum terdaftar.</small></span>
    </div>
    {errorMessage && <div className="notice form-notice" role="alert">{errorMessage}</div>}
    {notice && <div className="workflow-success" role="status">{notice}</div>}
    <div className="metric-grid approval-master-metrics">
      <div className="metric-card"><div className="metric-label">Anggota admin/finance</div><div className="metric-value">{members.length}</div><div className="metric-foot">Sumber: memberships organisasi aktif</div></div>
      <div className="metric-card"><div className="metric-label">Checker aktif</div><div className="metric-value">{checkerCount}</div><div className="metric-foot">Bisa dipilih selain maker</div></div>
      <div className="metric-card"><div className="metric-label">Approver aktif</div><div className="metric-value">{approverCount}</div><div className="metric-foot">Bisa dipilih selain maker/checker</div></div>
    </div>
    {(checkerCount === 0 || approverCount === 0) && <div className="notice approval-master-warning" role="status">
      Aktifkan minimal satu checker dan satu approver di bawah. Untuk dapat mengirim draft, organisasi perlu memiliki setidaknya tiga anggota berbeda: maker, checker, dan approver.
    </div>}
    <section className="panel workflow-panel">
      <div className="panel-head"><div><h2>Daftar anggota dan hak approval</h2><p>Checker dan approver boleh orang yang sama untuk dokumen berbeda, tetapi satu draft tetap memerlukan dua orang berbeda dari maker.</p></div><span className="module-record-count">{members.length} anggota</span></div>
      <div className="table-wrap"><table><thead><tr><th>ANGGOTA</th><th>ROLE</th><th>CHECKER</th><th>APPROVER</th><th>AKSI</th></tr></thead><tbody>
        {members.length ? members.map(member => {
          const draft = drafts[member.user_id] || { can_check: false, can_approve: false };
          return <tr key={member.user_id}>
            <td>{member.email}</td>
            <td>{member.role}</td>
            <td><label className="approval-master-checkbox"><input type="checkbox" checked={draft.can_check} onChange={event => setDrafts(current => ({ ...current, [member.user_id]: { ...draft, can_check: event.target.checked } }))}/>Aktif</label></td>
            <td><label className="approval-master-checkbox"><input type="checkbox" checked={draft.can_approve} onChange={event => setDrafts(current => ({ ...current, [member.user_id]: { ...draft, can_approve: event.target.checked } }))}/>Aktif</label></td>
            <td><button type="button" className="primary-btn compact" disabled={!hasChanges(member) || savingUser === member.user_id} onClick={() => void save(member)}>{savingUser === member.user_id ? 'Menyimpan…' : 'Simpan hak'}</button></td>
          </tr>;
        }) : <tr><td className="module-empty" colSpan={5}>Belum ada anggota admin/finance pada organisasi ini.</td></tr>}
      </tbody></table></div>
    </section>
  </div>;
}
