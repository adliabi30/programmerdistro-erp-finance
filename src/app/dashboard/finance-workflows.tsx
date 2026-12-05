'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type WorkflowModule = 'dimensions' | 'recurring' | 'accrual' | 'approval';
type AccountOption = { id: string; code: string; name: string };
type DimensionOption = { id: string; code: string; name: string };
type DimensionValue = { id: string; dimension_id: string; code: string; name: string };
type DimensionRule = { account_id: string; dimension_id: string; is_required: boolean };
type ApprovalMember = { user_id: string; email: string; role: string; can_check: boolean; can_approve: boolean };
type DraftRecord = {
  id: string; draft_no: string; entry_date: string; memo: string; status: string; created_by: string;
};
type ApprovalStep = {
  draft_id: string; step_no: number; role: 'checker' | 'approver'; assigned_to: string;
  status: string; action_by: string | null; comment: string | null;
};
type ModuleRecord = Record<string, unknown>;

const isValidDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00`));

export default function FinanceWorkflows({ moduleId }: { moduleId: WorkflowModule }) {
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [dimensions, setDimensions] = useState<DimensionOption[]>([]);
  const [dimensionValues, setDimensionValues] = useState<DimensionValue[]>([]);
  const [rules, setRules] = useState<DimensionRule[]>([]);
  const [members, setMembers] = useState<ApprovalMember[]>([]);
  const [rows, setRows] = useState<ModuleRecord[]>([]);
  const [steps, setSteps] = useState<ApprovalStep[]>([]);
  const [userId, setUserId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [dimensionForm, setDimensionForm] = useState({ code: '', name: '', type: 'cost_center' });
  const [valueForm, setValueForm] = useState({ dimensionId: '', code: '', name: '' });
  const [ruleForm, setRuleForm] = useState({ accountId: '', dimensionId: '' });
  const [entryForm, setEntryForm] = useState({
    code: '', name: '', memo: '', frequency: 'monthly', interval: '1',
    startsOn: new Date().toISOString().slice(0, 10), endsOn: '',
    reference: '', description: '', accrualDate: new Date().toISOString().slice(0, 10),
    reversalDate: new Date().toISOString().slice(0, 10),
    debitAccountId: '', creditAccountId: '', amount: '',
    checkerId: '', approverId: '',
  });
  const [lineDimensions, setLineDimensions] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<Record<string, string>>({});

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
    setUserId(auth.user.id);

    const [accountResult, dimensionResult, valueResult, ruleResult, memberResult, moduleResult] = await Promise.all([
      supabase.from('accounts').select('id,code,name').eq('is_active', true).eq('is_posting', true).order('code'),
      supabase.from('dimensions').select('id,code,name').eq('is_active', true).order('code'),
      supabase.from('dimension_values').select('id,dimension_id,code,name').eq('is_active', true).order('code'),
      supabase.from('account_dimension_rules').select('account_id,dimension_id,is_required').eq('is_required', true),
      supabase.rpc('get_finance_approval_members'),
      moduleId === 'dimensions'
        ? supabase.from('dimensions').select('id,code,name,dimension_type,is_active,created_at').order('code').limit(50)
        : moduleId === 'recurring'
          ? supabase.from('recurring_journals').select('id,code,name,memo,frequency,starts_on,next_run_on,ends_on,status,checker_id,approver_id').order('next_run_on').limit(50)
          : moduleId === 'accrual'
            ? supabase.from('accruals').select('id,reference_no,description,accrual_date,reversal_date,amount,status,source_journal_entry_id,reversal_journal_entry_id').order('accrual_date', { ascending: false }).limit(50)
            : supabase.from('journal_drafts').select('id,draft_no,entry_date,memo,status,created_by').order('created_at', { ascending: false }).limit(50),
    ]);

    const failures = [
      accountResult.error?.message,
      dimensionResult.error?.message,
      valueResult.error?.message,
      ruleResult.error?.message,
      memberResult.error?.message,
      moduleResult.error?.message,
    ].filter((message): message is string => Boolean(message));
    if (failures.length) {
      setErrorMessage(`Gagal memuat referensi/workflow Supabase: ${failures.join(' · ')}`);
      setLoading(false);
      return;
    }
    setAccounts((accountResult.data || []) as AccountOption[]);
    setDimensions((dimensionResult.data || []) as DimensionOption[]);
    setDimensionValues((valueResult.data || []) as DimensionValue[]);
    setRules((ruleResult.data || []) as DimensionRule[]);
    setMembers((memberResult.data || []) as ApprovalMember[]);
    setRows((moduleResult.data || []) as ModuleRecord[]);
    if (moduleId === 'approval') {
      const { data: approvalSteps, error: approvalError } = await supabase
        .from('journal_approval_steps')
        .select('draft_id,step_no,role,assigned_to,status,action_by,comment')
        .eq('status', 'pending');
      if (approvalError) setErrorMessage(`Gagal memuat antrean persetujuan: ${approvalError.message}`);
      else setSteps((approvalSteps || []) as ApprovalStep[]);
    }
    setLoading(false);
  }, [moduleId]);

  useEffect(() => { void load(); }, [load]);

  const title = {
    dimensions: 'Mandatory Dimensions',
    recurring: 'Recurring Journal',
    accrual: 'Accrual & Auto-Reversal',
    approval: 'Maker · Checker · Approver',
  }[moduleId];
  const requiredDimensionsFor = (accountId: string) => rules.filter(rule => rule.account_id === accountId);
  const dimensionPayload = (accountId: string, lineNo: number) => requiredDimensionsFor(accountId).map(rule => ({
    dimension_id: rule.dimension_id,
    value_id: lineDimensions[`${lineNo}:${rule.dimension_id}`] || '',
  }));
  const validateEntry = (date: string) => {
    if (!Number(entryForm.amount) || Number(entryForm.amount) <= 0) return 'Nilai transaksi harus lebih besar dari nol.';
    if (!entryForm.debitAccountId || !entryForm.creditAccountId) return 'Pilih akun debit dan kredit.';
    if (!isValidDate(date)) return 'Tanggal transaksi tidak valid.';
    if (!entryForm.checkerId || !entryForm.approverId || entryForm.checkerId === entryForm.approverId || [entryForm.checkerId, entryForm.approverId].includes(userId)) {
      return 'Pilih checker dan approver yang berbeda dari maker dan satu sama lain.';
    }
    const missing = [
      ...dimensionPayload(entryForm.debitAccountId, 1),
      ...dimensionPayload(entryForm.creditAccountId, 2),
    ].some(item => !item.value_id);
    return missing ? 'Lengkapi semua mandatory dimension pada akun debit/kredit.' : '';
  };
  const validateRecurring = () => {
    const entryError = validateEntry(entryForm.startsOn);
    if (entryError) return entryError;
    if (!entryForm.code.trim() || !entryForm.name.trim() || !entryForm.memo.trim()) return 'Kode, nama jadwal, dan deskripsi jurnal wajib diisi.';
    if (!Number.isInteger(Number(entryForm.interval)) || Number(entryForm.interval) < 1) return 'Interval harus berupa bilangan bulat minimal 1.';
    if (entryForm.endsOn && (!isValidDate(entryForm.endsOn) || entryForm.endsOn < entryForm.startsOn)) return 'Tanggal akhir harus sama atau sesudah tanggal mulai.';
    return '';
  };
  const validateAccrual = () => {
    const entryError = validateEntry(entryForm.accrualDate);
    if (entryError) return entryError;
    if (!entryForm.reference.trim() || !entryForm.description.trim()) return 'Nomor referensi dan deskripsi akrual wajib diisi.';
    if (!isValidDate(entryForm.reversalDate) || entryForm.reversalDate < entryForm.accrualDate) return 'Tanggal pembalik harus sama atau sesudah tanggal akrual.';
    return '';
  };
  const journalLines = () => [
    { account_id: entryForm.debitAccountId, description: entryForm.description || entryForm.memo, debit: Number(entryForm.amount), credit: 0, dimensions: dimensionPayload(entryForm.debitAccountId, 1) },
    { account_id: entryForm.creditAccountId, description: entryForm.description || entryForm.memo, debit: 0, credit: Number(entryForm.amount), dimensions: dimensionPayload(entryForm.creditAccountId, 2) },
  ];

  function simulate(message: string, validationError = '') {
    setErrorMessage(validationError);
    setNotice(validationError ? '' : `${message} Simulasi saja: tidak ada data yang disimpan ke Supabase.`);
  }

  async function saveRpc(name: string, args: Record<string, unknown>, successMessage: string) {
    if (!supabase) return;
    if (!window.confirm(`Simpan ke database Supabase? ${successMessage}`)) return;
    setBusy(true);
    setErrorMessage('');
    setNotice('');
    const { error } = await supabase.rpc(name, args);
    setBusy(false);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setNotice(successMessage);
    await load();
  }

  async function createDimension(event: React.FormEvent) {
    event.preventDefault();
    const validation = !dimensionForm.code.trim() || !dimensionForm.name.trim() ? 'Kode dan nama dimensi wajib diisi.' : '';
    if (validation) { simulate('', validation); return; }
    await saveRpc('create_finance_dimension', {
      p_code: dimensionForm.code, p_name: dimensionForm.name, p_type: dimensionForm.type,
    }, 'Dimensi berhasil disimpan.');
  }

  async function createDimensionValue(event: React.FormEvent) {
    event.preventDefault();
    if (!valueForm.dimensionId || !valueForm.code.trim() || !valueForm.name.trim()) {
      simulate('', 'Pilih dimensi dan lengkapi kode serta nama nilai.');
      return;
    }
    await saveRpc('create_finance_dimension_value', {
      p_dimension_id: valueForm.dimensionId, p_code: valueForm.code, p_name: valueForm.name,
    }, 'Nilai dimensi berhasil disimpan.');
  }

  async function setRequiredRule(event: React.FormEvent) {
    event.preventDefault();
    if (!ruleForm.accountId || !ruleForm.dimensionId) {
      simulate('', 'Pilih akun posting dan dimensi.');
      return;
    }
    await saveRpc('set_account_dimension_required', {
      p_account_id: ruleForm.accountId, p_dimension_id: ruleForm.dimensionId, p_required: true,
    }, 'Aturan mandatory dimension berhasil disimpan.');
  }

  async function removeRequiredRule(accountId: string, dimensionId: string) {
    await saveRpc('set_account_dimension_required', {
      p_account_id: accountId, p_dimension_id: dimensionId, p_required: false,
    }, 'Aturan mandatory dimension dihapus.');
  }

  async function saveRecurring(event: React.FormEvent) {
    event.preventDefault();
    const invalid = validateRecurring();
    if (invalid) { simulate('', invalid); return; }
    await saveRpc('create_recurring_journal', {
      p_code: entryForm.code,
      p_name: entryForm.name,
      p_memo: entryForm.memo,
      p_frequency: entryForm.frequency,
      p_interval_count: Number(entryForm.interval),
      p_starts_on: entryForm.startsOn,
      p_ends_on: entryForm.endsOn || null,
      p_checker_id: entryForm.checkerId,
      p_approver_id: entryForm.approverId,
      p_lines: journalLines(),
    }, 'Jadwal tersimpan. Saat jatuh tempo, sistem membuat draft untuk checker.');
  }

  async function saveAccrual(event: React.FormEvent) {
    event.preventDefault();
    const invalid = validateAccrual();
    if (invalid) { simulate('', invalid); return; }
    await saveRpc('create_accrual', {
      p_reference_no: entryForm.reference,
      p_description: entryForm.description,
      p_accrual_date: entryForm.accrualDate,
      p_reversal_date: entryForm.reversalDate,
      p_checker_id: entryForm.checkerId,
      p_approver_id: entryForm.approverId,
      p_lines: journalLines(),
    }, 'Akrual tersimpan sebagai draft approval. Pembalik akan auto-post saat jatuh tempo.');
  }

  async function reviewDraft(draftId: string, decision: 'approve' | 'reject') {
    const comment = comments[draftId] || '';
    if (decision === 'reject' && !comment.trim()) {
      setErrorMessage('Alasan penolakan wajib diisi.');
      return;
    }
    await saveRpc('review_journal_draft', {
      p_draft_id: draftId, p_decision: decision, p_comment: comment,
    }, decision === 'approve' ? 'Keputusan approval berhasil diproses.' : 'Draft ditolak.');
  }

  async function runDueSchedules() {
    if (!window.confirm('Jalankan semua jadwal yang sudah jatuh tempo? Ini membuat draft jurnal di database dan mengirimkannya ke checker.')) return;
    setBusy(true);
    setErrorMessage('');
    const { data, error } = await supabase!.rpc('process_due_recurring_journals');
    setBusy(false);
    if (error) setErrorMessage(error.message);
    else { setNotice(`${Number(data || 0)} draft jurnal dibuat dari jadwal jatuh tempo.`); await load(); }
  }

  const approvalItems = useMemo(() => rows.filter(row => steps.some(step => step.draft_id === row.id && step.assigned_to === userId)), [rows, steps, userId]);
  const requiredRuleCount = rules.length;

  if (loading) return <div className="content"><div className="panel module-empty">Memuat workflow dan referensi Supabase…</div></div>;

  return <div className="content finance-workflow">
    <div className="page-heading">
      <div><p className="eyebrow">WORKFLOW KEUANGAN · LIVE SUPABASE</p><h1>{title}</h1>
        <p className="muted">Data ditarik dari organisasi aktif. Gunakan simulasi untuk memvalidasi tanpa menyimpan.</p></div>
      <button className="secondary-btn" onClick={() => void load()} disabled={busy}>Muat ulang</button>
    </div>
    <div className="setup-banner workflow-simulation-banner">
      <span><b>Simulasi non-persisten</b><small>Tombol “Simulasikan” hanya memeriksa input di browser. Tombol “Simpan” akan menulis permanen ke Supabase dan memerlukan konfirmasi.</small></span>
    </div>
    {errorMessage && <div className="notice form-notice" role="alert">{errorMessage}</div>}
    {notice && <div className="workflow-success" role="status">{notice}</div>}
    {(moduleId === 'recurring' || moduleId === 'accrual')
      && (!members.some(member => member.can_check && member.user_id !== userId)
        || !members.some(member => member.can_approve && member.user_id !== userId))
      && <div className="notice form-notice" role="status">Checker/approver belum dikonfigurasi untuk dipilih. Aktifkan anggota melalui modul “Master checker &amp; approver” di menu sebelah kiri.</div>}

    {moduleId === 'dimensions' && <div className="workflow-grid">
      <section className="panel workflow-panel">
        <div className="panel-head"><div><h2>Buat dimensi</h2><p>Dimensi aktif untuk cost center, proyek, lokasi, atau divisi.</p></div></div>
        <form className="workflow-form" onSubmit={createDimension}>
          <label>Kode<input value={dimensionForm.code} onChange={event => setDimensionForm({ ...dimensionForm, code: event.target.value })} required maxLength={32}/></label>
          <label>Nama<input value={dimensionForm.name} onChange={event => setDimensionForm({ ...dimensionForm, name: event.target.value })} required maxLength={100}/></label>
          <label>Jenis<select value={dimensionForm.type} onChange={event => setDimensionForm({ ...dimensionForm, type: event.target.value })}><option value="cost_center">Cost center</option><option value="project">Project</option><option value="location">Location</option><option value="department">Department</option><option value="custom">Custom</option></select></label>
          <div className="workflow-actions"><button type="button" className="secondary-btn" onClick={() => simulate(`Dimensi ${dimensionForm.code || '(tanpa kode)'} akan dibuat.`)}>Simulasikan</button><button className="primary-btn compact" disabled={busy}>Simpan dimensi</button></div>
        </form>
      </section>
      <section className="panel workflow-panel">
        <div className="panel-head"><div><h2>Tambahkan nilai dimensi</h2><p>Contoh nilai: CC-OPS, PRJ-001, atau lokasi kantor.</p></div></div>
        <form className="workflow-form" onSubmit={createDimensionValue}>
          <label>Dimensi<select value={valueForm.dimensionId} onChange={event => setValueForm({ ...valueForm, dimensionId: event.target.value })} required><option value="">Pilih dimensi</option>{dimensions.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></label>
          <label>Kode nilai<input value={valueForm.code} onChange={event => setValueForm({ ...valueForm, code: event.target.value })} required maxLength={32}/></label>
          <label>Nama nilai<input value={valueForm.name} onChange={event => setValueForm({ ...valueForm, name: event.target.value })} required maxLength={100}/></label>
          <div className="workflow-actions"><button type="button" className="secondary-btn" onClick={() => simulate(`Nilai ${valueForm.code || '(tanpa kode)'} akan ditambahkan.`)}>Simulasikan</button><button className="primary-btn compact" disabled={busy || !dimensions.length}>Simpan nilai</button></div>
        </form>
      </section>
      <section className="panel workflow-panel">
        <div className="panel-head"><div><h2>Wajibkan dimensi pada akun</h2><p>Validasi ini diterapkan database sebelum jurnal dibuat.</p></div></div>
        <form className="workflow-form" onSubmit={setRequiredRule}>
          <label>Akun posting<select value={ruleForm.accountId} onChange={event => setRuleForm({ ...ruleForm, accountId: event.target.value })} required><option value="">Pilih akun</option>{accounts.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></label>
          <label>Dimensi wajib<select value={ruleForm.dimensionId} onChange={event => setRuleForm({ ...ruleForm, dimensionId: event.target.value })} required><option value="">Pilih dimensi</option>{dimensions.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></label>
          <div className="workflow-actions"><button type="button" className="secondary-btn" onClick={() => simulate('Jurnal pada akun ini akan membutuhkan nilai dimensi sebelum dapat diposting.')}>Simulasikan</button><button className="primary-btn compact" disabled={busy || !accounts.length || !dimensions.length}>Terapkan aturan</button></div>
        </form>
      </section>
      <section className="panel workflow-panel workflow-wide"><div className="panel-head"><div><h2>Dimensi tersedia</h2><p>{dimensions.length} dimensi · {dimensionValues.length} nilai · {requiredRuleCount} aturan wajib dari Supabase</p></div></div>
        <DataTable columns={['Kode','Nama','Jenis','Status']} rows={rows.map(row => [row.code,row.name,row.dimension_type,row.is_active ? 'Aktif':'Nonaktif'])}/>
      </section>
      <section className="panel workflow-panel workflow-wide"><div className="panel-head"><div><h2>Aturan mandatory aktif</h2><p>Penghapusan aturan juga mengubah validasi transaksi berikutnya.</p></div></div>
        <div className="table-wrap"><table><thead><tr><th>AKUN</th><th>DIMENSI</th><th>AKSI</th></tr></thead><tbody>
          {rules.length ? rules.map(rule => <tr key={`${rule.account_id}:${rule.dimension_id}`}>
            <td>{accounts.find(account => account.id === rule.account_id)?.code || rule.account_id}</td>
            <td>{dimensions.find(dimension => dimension.id === rule.dimension_id)?.name || rule.dimension_id}</td>
            <td><button className="danger-btn" type="button" disabled={busy} onClick={() => void removeRequiredRule(rule.account_id, rule.dimension_id)}>Hapus aturan</button></td>
          </tr>) : <tr><td className="module-empty" colSpan={3}>Belum ada aturan mandatory aktif.</td></tr>}
        </tbody></table></div>
      </section>
    </div>}

    {moduleId === 'recurring' && <div className="workflow-grid">
      <section className="panel workflow-panel workflow-wide">
        <div className="panel-head"><div><h2>Buat recurring journal</h2><p>Jadwal menghasilkan draft seimbang yang menunggu checker dan approver.</p></div></div>
        <form className="workflow-form workflow-form-grid" onSubmit={saveRecurring}>
          <label>Kode jadwal<input value={entryForm.code} onChange={event => setEntryForm({ ...entryForm, code: event.target.value })} required/></label>
          <label>Nama jadwal<input value={entryForm.name} onChange={event => setEntryForm({ ...entryForm, name: event.target.value })} required/></label>
          <label>Frekuensi<select value={entryForm.frequency} onChange={event => setEntryForm({ ...entryForm, frequency: event.target.value })}><option value="daily">Harian</option><option value="weekly">Mingguan</option><option value="monthly">Bulanan</option><option value="quarterly">Kuartalan</option><option value="yearly">Tahunan</option></select></label>
          <label>Interval<input type="number" min="1" value={entryForm.interval} onChange={event => setEntryForm({ ...entryForm, interval: event.target.value })} required/></label>
          <label>Mulai tanggal<input type="date" value={entryForm.startsOn} onChange={event => setEntryForm({ ...entryForm, startsOn: event.target.value })} required/></label>
          <label>Sampai tanggal (opsional)<input type="date" value={entryForm.endsOn} onChange={event => setEntryForm({ ...entryForm, endsOn: event.target.value })}/></label>
          <label>Deskripsi jurnal<input value={entryForm.memo} onChange={event => setEntryForm({ ...entryForm, memo: event.target.value })} required/></label>
          <label>Nilai jurnal<input type="number" min="0.01" step="0.01" value={entryForm.amount} onChange={event => setEntryForm({ ...entryForm, amount: event.target.value })} required/></label>
          <EntryAccountSelect label="Akun debit" value={entryForm.debitAccountId} accounts={accounts} onChange={value => setEntryForm({ ...entryForm, debitAccountId: value })}/>
          <EntryAccountSelect label="Akun kredit" value={entryForm.creditAccountId} accounts={accounts} onChange={value => setEntryForm({ ...entryForm, creditAccountId: value })}/>
          <MemberSelect label="Checker" role="checker" value={entryForm.checkerId} members={members} currentUser={userId} other={entryForm.approverId} onChange={value => setEntryForm({ ...entryForm, checkerId: value })}/>
          <MemberSelect label="Approver" role="approver" value={entryForm.approverId} members={members} currentUser={userId} other={entryForm.checkerId} onChange={value => setEntryForm({ ...entryForm, approverId: value })}/>
          <DimensionSelectors accounts={[entryForm.debitAccountId,entryForm.creditAccountId]} rules={rules} dimensions={dimensions} values={dimensionValues} selected={lineDimensions} onChange={(key,value)=>setLineDimensions(old=>({...old,[key]:value}))}/>
          <div className="workflow-actions workflow-wide"><button type="button" className="secondary-btn" onClick={() => simulate(`Jadwal ${entryForm.name || '(tanpa nama)'} akan membuat draft ${entryForm.frequency} mulai ${entryForm.startsOn}.`, validateRecurring())}>Simulasikan</button><button className="primary-btn compact" disabled={busy}>Simpan jadwal</button><button type="button" className="secondary-btn" onClick={() => void runDueSchedules()} disabled={busy}>Proses jadwal jatuh tempo</button></div>
        </form>
      </section>
      <section className="panel workflow-panel workflow-wide"><div className="panel-head"><div><h2>Jadwal tersimpan</h2><p>{rows.length} jadwal dari Supabase</p></div></div>
        <DataTable columns={['Kode','Nama','Frekuensi','Berikutnya','Status']} rows={rows.map(row => [row.code,row.name,row.frequency,row.next_run_on,row.status])}/>
      </section>
    </div>}

    {moduleId === 'accrual' && <div className="workflow-grid">
      <section className="panel workflow-panel workflow-wide">
        <div className="panel-head"><div><h2>Buat accrual</h2><p>Akrual masuk maker-checker-approver. Pembalik akan otomatis diposting saat tanggalnya tiba.</p></div></div>
        <form className="workflow-form workflow-form-grid" onSubmit={saveAccrual}>
          <label>Nomor referensi<input value={entryForm.reference} onChange={event => setEntryForm({ ...entryForm, reference: event.target.value })} required/></label>
          <label>Deskripsi<input value={entryForm.description} onChange={event => setEntryForm({ ...entryForm, description: event.target.value })} required/></label>
          <label>Tanggal akrual<input type="date" value={entryForm.accrualDate} onChange={event => setEntryForm({ ...entryForm, accrualDate: event.target.value })} required/></label>
          <label>Tanggal auto-reversal<input type="date" value={entryForm.reversalDate} onChange={event => setEntryForm({ ...entryForm, reversalDate: event.target.value })} required/></label>
          <label>Nilai akrual<input type="number" min="0.01" step="0.01" value={entryForm.amount} onChange={event => setEntryForm({ ...entryForm, amount: event.target.value })} required/></label>
          <EntryAccountSelect label="Akun debit" value={entryForm.debitAccountId} accounts={accounts} onChange={value => setEntryForm({ ...entryForm, debitAccountId: value })}/>
          <EntryAccountSelect label="Akun kredit" value={entryForm.creditAccountId} accounts={accounts} onChange={value => setEntryForm({ ...entryForm, creditAccountId: value })}/>
          <MemberSelect label="Checker" role="checker" value={entryForm.checkerId} members={members} currentUser={userId} other={entryForm.approverId} onChange={value => setEntryForm({ ...entryForm, checkerId: value })}/>
          <MemberSelect label="Approver" role="approver" value={entryForm.approverId} members={members} currentUser={userId} other={entryForm.checkerId} onChange={value => setEntryForm({ ...entryForm, approverId: value })}/>
          <DimensionSelectors accounts={[entryForm.debitAccountId,entryForm.creditAccountId]} rules={rules} dimensions={dimensions} values={dimensionValues} selected={lineDimensions} onChange={(key,value)=>setLineDimensions(old=>({...old,[key]:value}))}/>
          <div className="workflow-actions workflow-wide"><button type="button" className="secondary-btn" onClick={() => simulate(`Akrual ${entryForm.reference || '(tanpa referensi)'} akan dibuat sebagai draft approval; pembalik dijadwalkan ${entryForm.reversalDate}.`, validateAccrual())}>Simulasikan</button><button className="primary-btn compact" disabled={busy}>Simpan accrual</button></div>
        </form>
      </section>
      <section className="panel workflow-panel workflow-wide"><div className="panel-head"><div><h2>Akrual tersimpan</h2><p>{rows.length} akrual dari Supabase · pembalik jatuh tempo diproses oleh scheduler harian</p></div></div>
        <DataTable columns={['Referensi','Deskripsi','Tanggal akrual','Tanggal reversal','Nilai','Status']} rows={rows.map(row => [row.reference_no,row.description,row.accrual_date,row.reversal_date,formatMoney(row.amount),row.status])}/>
      </section>
    </div>}

    {moduleId === 'approval' && <section className="panel workflow-panel">
      <div className="panel-head"><div><h2>Antrean persetujuan saya</h2><p>Draft dibuat oleh anggota lain. Checker harus selesai sebelum approver.</p></div><span className="module-record-count">{approvalItems.length} menunggu tindakan</span></div>
      {approvalItems.length ? <div className="table-wrap"><table><thead><tr><th>DRAFT</th><th>TANGGAL</th><th>DESKRIPSI</th><th>TAHAP</th><th>KEPUTUSAN</th></tr></thead>
        <tbody>{approvalItems.map(row => {
          const draft = row as unknown as DraftRecord;
          const step = steps.find(item => item.draft_id === draft.id && item.assigned_to === userId);
          if (!step) return null;
          return <tr key={draft.id}><td>{draft.draft_no}</td><td>{draft.entry_date}</td><td>{draft.memo}</td><td>{step.role}</td><td>
            <div className="approval-actions"><input aria-label="Komentar keputusan" placeholder={step.role === 'checker' ? 'Catatan pemeriksaan' : 'Catatan approval'} value={comments[draft.id] || ''} onChange={event => setComments(old => ({ ...old, [draft.id]: event.target.value }))}/>
              <button type="button" className="secondary-btn" onClick={() => simulate(`Draft ${draft.draft_no}: ${step.role} menyetujui; ${step.role === 'checker' ? 'dikirim ke approver' : 'akan diposting'}.`)}>Simulasikan</button>
              <button type="button" className="primary-btn compact" disabled={busy} onClick={() => void reviewDraft(draft.id, 'approve')}>{step.role === 'checker' ? 'Setujui review' : 'Setujui & posting'}</button>
              <button type="button" className="button danger-btn" disabled={busy} onClick={() => void reviewDraft(draft.id, 'reject')}>Tolak</button>
            </div>
          </td></tr>;
        })}</tbody></table></div> : <div className="workflow-empty">{loading ? 'Memuat…' : 'Tidak ada draft yang menunggu tindakan Anda.'}</div>}
    </section>}
    {moduleId !== 'approval' && <div className="workflow-success workflow-rule-note">
      {moduleId === 'dimensions'
        ? 'Validasi mandatory dimension juga dijalankan di database ketika draft dibuat atau jurnal diposting.'
        : moduleId === 'recurring'
          ? 'Scheduler harian membuat draft recurring yang due. Posting baru terjadi setelah checker dan approver menyetujui.'
          : 'Auto-reversal mengikuti keputusan Anda: scheduler mem-post jurnal pembalik otomatis. Periode yang terkunci dilewati dan perlu ditangani sebelum periode dibuka kembali.'}
    </div>}
  </div>;
}

function EntryAccountSelect({ label, value, accounts, onChange }: { label: string; value: string; accounts: AccountOption[]; onChange: (value: string) => void }) {
  return <label>{label}<select value={value} onChange={event => onChange(event.target.value)} required><option value="">Pilih akun posting</option>{accounts.map(account => <option value={account.id} key={account.id}>{account.code} · {account.name}</option>)}</select></label>;
}

function MemberSelect({ label, role, value, members, currentUser, other, onChange }: { label: string; role: 'checker' | 'approver'; value: string; members: ApprovalMember[]; currentUser: string; other: string; onChange: (value: string) => void }) {
  const isEligible = (member: ApprovalMember) => role === 'checker' ? member.can_check : member.can_approve;
  return <label>{label}<select value={value} onChange={event => onChange(event.target.value)} required><option value="">Pilih anggota aktif</option>{members.filter(member => isEligible(member) && member.user_id !== currentUser && member.user_id !== other).map(member => <option value={member.user_id} key={member.user_id}>{member.email} · {member.role}</option>)}</select></label>;
}

function DimensionSelectors({ accounts, rules, dimensions, values, selected, onChange }: { accounts: string[]; rules: DimensionRule[]; dimensions: DimensionOption[]; values: DimensionValue[]; selected: Record<string, string>; onChange: (key: string, value: string) => void }) {
  const required = accounts.flatMap((accountId, index) => rules.filter(rule => rule.account_id === accountId).map(rule => ({ ...rule, lineNo: index + 1 })));
  if (!required.length) return null;
  return <div className="workflow-dimensions workflow-wide"><b>Mandatory dimensions per baris</b>{required.map(rule => {
    const dimension = dimensions.find(item => item.id === rule.dimension_id);
    const key = `${rule.lineNo}:${rule.dimension_id}`;
    return <label key={key}>Baris {rule.lineNo} · {dimension?.name || 'Dimensi'}<select value={selected[key] || ''} onChange={event => onChange(key, event.target.value)} required><option value="">Pilih nilai</option>{values.filter(value => value.dimension_id === rule.dimension_id).map(value => <option value={value.id} key={value.id}>{value.code} · {value.name}</option>)}</select></label>;
  })}</div>;
}

function DataTable({ columns, rows }: { columns: string[]; rows: unknown[][] }) {
  return <div className="table-wrap"><table><thead><tr>{columns.map(column => <th key={column}>{column.toUpperCase()}</th>)}</tr></thead><tbody>
    {rows.length ? rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell === null || cell === undefined || cell === '' ? '—' : String(cell)}</td>)}</tr>)
      : <tr><td className="module-empty" colSpan={columns.length}>Belum ada data di Supabase.</td></tr>}
  </tbody></table></div>;
}

function formatMoney(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(amount) : '—';
}
