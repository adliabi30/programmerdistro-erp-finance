'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type GovernanceModule = 'tax' | 'period' | 'audit' | 'settings' | 'help';
type Account = { id: string; code: string; name: string; category: string };
type TaxCode = { id: string; code: string; name: string; tax_type: string; rate: number; tax_account_id: string; is_active: boolean };
type TaxSummary = { tax_type: string; tax_code_id: string; tax_code: string; tax_name: string; rate: number; taxable_base: number; tax_amount: number; document_count: number };
type Period = { period_year: number; period_month: number; status: string; locked_at: string | null; lock_reason: string | null; locked_by: string | null };
type PeriodEvent = { period_year: number; period_month: number; previous_status: string; new_status: string; reason: string; changed_by: string; changed_at: string };
type AuditEntry = { id: number; created_at: string; actor_id: string | null; action: string; table_name: string; record_id: string | null; before_data: Record<string, unknown> | null; after_data: Record<string, unknown> | null };
type HelpArticle = { id: string; slug: string; category: string; title: string; content: string };
type HelpRequest = { id: string; subject: string; description: string; status: string; created_at: string; created_by: string };
type FinanceSettings = { legal_name: string; tax_registration_number: string; tax_country_code: string; base_currency: string; timezone: string; fiscal_year_start_month: number };
type DimensionRule = { account_id: string };
type TaxForm = { code: string; name: string; tax_type: string; rate: string; tax_account_id: string };
type HelpForm = { subject: string; description: string };

const currentYear = new Date().getFullYear();
const monthNames = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const initialSettings: FinanceSettings = {
  legal_name: '', tax_registration_number: '', tax_country_code: 'ID', base_currency: 'IDR',
  timezone: 'Asia/Jakarta', fiscal_year_start_month: 1,
};
const empty = (message: string) => <tr><td className="module-empty" colSpan={20}>{message}</td></tr>;
const statusLabel: Record<string, string> = {
  open: 'Terbuka', review: 'Review', soft_locked: 'Soft lock', hard_locked: 'Hard lock', closed: 'Ditutup',
  sales: 'Pajak keluaran', purchase: 'Pajak masukan', withholding: 'Pajak potong',
  in_progress: 'Diproses', resolved: 'Selesai',
  INSERT: 'Tambah', UPDATE: 'Ubah', DELETE: 'Hapus',
};
type WorkspaceContext = { organizationId: string; userId: string; role: string };

async function getWorkspaceContext() {
  if (!supabase) return { context: null, error: 'Supabase belum dikonfigurasi.' };
  const { data: userResult, error: userError } = await supabase.auth.getUser();
  if (userError) return { context: null, error: `Gagal memverifikasi sesi: ${userError.message}` };
  if (!userResult.user) return { context: null, error: 'Sesi pengguna tidak ditemukan.' };
  const { data: membership, error: membershipError } = await supabase.from('memberships')
    .select('organization_id,role').eq('user_id', userResult.user.id)
    .in('role', ['admin','finance'])
    .order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (membershipError) return { context: null, error: `Gagal memuat organisasi aktif: ${membershipError.message}` };
  if (!membership) return { context: null, error: 'Pengguna belum memiliki akses admin/finance pada organisasi.' };
  return {
    context: { organizationId: membership.organization_id, userId: userResult.user.id, role: membership.role } as WorkspaceContext,
    error: '',
  };
}

export default function GovernanceWorkspace({ moduleId }: { moduleId: GovernanceModule }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [dimensionRules, setDimensionRules] = useState<DimensionRule[]>([]);
  const [taxCodes, setTaxCodes] = useState<TaxCode[]>([]);
  const [summary, setSummary] = useState<TaxSummary[]>([]);
  const [taxYear, setTaxYear] = useState(currentYear);
  const [taxMonth, setTaxMonth] = useState(new Date().getMonth() + 1);
  const [editingTaxId, setEditingTaxId] = useState('');
  const [taxForm, setTaxForm] = useState<TaxForm>({ code: '', name: '', tax_type: 'sales', rate: '', tax_account_id: '' });
  const [periodYear, setPeriodYear] = useState(currentYear);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [periodEvents, setPeriodEvents] = useState<PeriodEvent[]>([]);
  const [periodReason, setPeriodReason] = useState<Record<number, string>>({});
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [auditAction, setAuditAction] = useState('all');
  const [auditTable, setAuditTable] = useState('');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState<number | null>(null);
  const [settings, setSettings] = useState<FinanceSettings>(initialSettings);
  const [organizationName, setOrganizationName] = useState('');
  const [articles, setArticles] = useState<HelpArticle[]>([]);
  const [requests, setRequests] = useState<HelpRequest[]>([]);
  const [isOrgAdmin, setIsOrgAdmin] = useState(false);
  const [helpForm, setHelpForm] = useState<HelpForm>({ subject: '', description: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    if (!supabase) {
      setErrorMessage('Supabase belum dikonfigurasi.');
      setLoading(false);
      return;
    }
    const workspace = await getWorkspaceContext();
    if (!workspace.context) {
      setErrorMessage(workspace.error);
      setLoading(false);
      return;
    }
    const { organizationId, role } = workspace.context;

    if (moduleId === 'tax') {
      const [taxResult, accountResult, ruleResult, summaryResult] = await Promise.all([
        supabase.from('tax_codes').select('id,code,name,tax_type,rate,tax_account_id,is_active').eq('organization_id', organizationId).order('code'),
        supabase.from('accounts').select('id,code,name,category').eq('organization_id', organizationId).eq('is_active', true).eq('is_posting', true).order('code'),
        supabase.from('account_dimension_rules').select('account_id').eq('organization_id', organizationId).eq('is_required', true),
        supabase.rpc('get_tax_summary', { p_period_year: taxYear, p_period_month: taxMonth }),
      ]);
      const failures = [
        taxResult.error && `tax_codes: ${taxResult.error.message}`,
        accountResult.error && `accounts: ${accountResult.error.message}`,
        ruleResult.error && `account_dimension_rules: ${ruleResult.error.message}`,
        summaryResult.error && `ringkasan pajak: ${summaryResult.error.message}`,
      ].filter((value): value is string => Boolean(value));
      if (failures.length) setErrorMessage(`Gagal memuat Tax Engine: ${failures.join(' · ')}`);
      else {
        setTaxCodes((taxResult.data || []) as TaxCode[]);
        setAccounts((accountResult.data || []) as Account[]);
        setDimensionRules((ruleResult.data || []) as DimensionRule[]);
        setSummary((summaryResult.data || []) as TaxSummary[]);
      }
    } else if (moduleId === 'period') {
      const [periodResult, eventResult] = await Promise.all([
        supabase.from('accounting_periods').select('period_year,period_month,status,locked_at,lock_reason,locked_by').eq('organization_id', organizationId).eq('period_year', periodYear).order('period_month'),
        supabase.from('accounting_period_events').select('period_year,period_month,previous_status,new_status,reason,changed_by,changed_at').eq('organization_id', organizationId).eq('period_year', periodYear).order('changed_at', { ascending: false }).limit(50),
      ]);
      const failures = [
        periodResult.error && `accounting_periods: ${periodResult.error.message}`,
        eventResult.error && `accounting_period_events: ${eventResult.error.message}`,
      ].filter((value): value is string => Boolean(value));
      if (failures.length) setErrorMessage(`Gagal memuat kontrol periode: ${failures.join(' · ')}`);
      else {
        setPeriods((periodResult.data || []) as Period[]);
        setPeriodEvents((eventResult.data || []) as PeriodEvent[]);
      }
    } else if (moduleId === 'audit') {
      const { data, error } = await supabase.from('audit_logs')
        .select('id,created_at,actor_id,action,table_name,record_id,before_data,after_data')
        .eq('organization_id', organizationId).order('created_at', { ascending: false }).limit(500);
      if (error) setErrorMessage(`Gagal memuat audit log dari Supabase: ${error.message}`);
      else setAuditEntries((data || []) as AuditEntry[]);
    } else if (moduleId === 'settings') {
      const [settingsResult, organizationResult] = await Promise.all([
        supabase.from('organization_finance_settings').select('legal_name,tax_registration_number,tax_country_code,base_currency,timezone,fiscal_year_start_month').eq('organization_id', organizationId).maybeSingle(),
        supabase.from('organizations').select('name').eq('id', organizationId).maybeSingle(),
      ]);
      const failures = [
        settingsResult.error && `pengaturan organisasi: ${settingsResult.error.message}`,
        organizationResult.error && `organisasi: ${organizationResult.error.message}`,
      ].filter((value): value is string => Boolean(value));
      if (failures.length) setErrorMessage(`Gagal memuat pengaturan: ${failures.join(' · ')}`);
      else {
        setSettings({ ...initialSettings, ...(settingsResult.data || {}) });
        setOrganizationName(organizationResult.data?.name || '');
      }
    } else {
      const [articleResult, requestResult] = await Promise.all([
        supabase.from('finance_help_articles').select('id,slug,category,title,content').eq('is_published', true).order('category').order('title'),
        supabase.from('finance_help_requests').select('id,subject,description,status,created_at,created_by').eq('organization_id', organizationId).order('created_at', { ascending: false }).limit(30),
      ]);
      const failures = [
        articleResult.error && `panduan: ${articleResult.error.message}`,
        requestResult.error && `permintaan bantuan: ${requestResult.error.message}`,
      ].filter((value): value is string => Boolean(value));
      if (failures.length) setErrorMessage(`Gagal memuat Pusat Bantuan: ${failures.join(' · ')}`);
      else {
        setArticles((articleResult.data || []) as HelpArticle[]);
        setRequests((requestResult.data || []) as HelpRequest[]);
        setIsOrgAdmin(role === 'admin');
      }
    }
    setLoading(false);
  }, [moduleId, periodYear, taxMonth, taxYear]);

  useEffect(() => { void load(); }, [load]);

  async function submitRpc(name: string, args: Record<string, unknown>, successMessage: string, confirmMessage: string): Promise<boolean> {
    if (!supabase || saving) return false;
    if (!window.confirm(confirmMessage)) return false;
    setSaving(true);
    setErrorMessage('');
    setNotice('');
    const { error } = await supabase.rpc(name, args);
    setSaving(false);
    if (error) {
      setErrorMessage(error.message);
      return false;
    }
    setNotice(successMessage);
    await load();
    return true;
  }

  function editTaxCode(code: TaxCode) {
    setEditingTaxId(code.id);
    setTaxForm({ code: code.code, name: code.name, tax_type: code.tax_type, rate: String(code.rate), tax_account_id: code.tax_account_id });
  }

  function clearTaxForm() {
    setEditingTaxId('');
    setTaxForm({ code: '', name: '', tax_type: 'sales', rate: '', tax_account_id: '' });
  }

  async function saveTaxCode(event: FormEvent) {
    event.preventDefault();
    const saved = await submitRpc('save_tax_code', {
      p_code: taxForm.code,
      p_name: taxForm.name,
      p_tax_type: taxForm.tax_type,
      p_rate: Number(taxForm.rate),
      p_tax_account_id: taxForm.tax_account_id,
      p_tax_code_id: editingTaxId || null,
      p_is_active: true,
    }, editingTaxId ? 'Kode pajak berhasil diperbarui.' : 'Kode pajak berhasil ditambahkan.', 'Simpan kode pajak ke database organisasi?');
    if (saved) clearTaxForm();
  }

  async function changeTaxCodeStatus(code: TaxCode) {
    await submitRpc('save_tax_code', {
      p_code: code.code, p_name: code.name, p_tax_type: code.tax_type,
      p_rate: code.rate, p_tax_account_id: code.tax_account_id, p_tax_code_id: code.id,
      p_is_active: !code.is_active,
    }, `Kode pajak ${code.code} ${code.is_active ? 'dinonaktifkan' : 'diaktifkan'}.`, `Ubah status kode pajak ${code.code}?`);
  }

  async function initializeYear() {
    await submitRpc('initialize_accounting_year', { p_period_year: periodYear },
      `12 periode tahun ${periodYear} siap dikelola.`, `Inisialisasi 12 periode untuk tahun ${periodYear}?`);
  }

  async function setPeriodStatus(periodMonth: number, status: string) {
    const reason = periodReason[periodMonth]?.trim() || '';
    if (reason.length < 5) {
      setErrorMessage('Alasan perubahan periode minimal 5 karakter.');
      return;
    }
    if (!supabase || saving) return;
    if (!window.confirm(`Ubah periode ${monthNames[periodMonth - 1]} ${periodYear} menjadi ${statusLabel[status]}?`)) return;
    setSaving(true);
    setErrorMessage('');
    setNotice('');
    const initialized = await supabase.rpc('initialize_accounting_year', { p_period_year: periodYear });
    if (initialized.error) {
      setSaving(false);
      setErrorMessage(initialized.error.message);
      return;
    }
    const { error } = await supabase.rpc('set_accounting_period_status', {
      p_period_year: periodYear, p_period_month: periodMonth, p_new_status: status, p_reason: reason,
    });
    setSaving(false);
    if (error) {
      setErrorMessage(error.message);
      return;
    }
    setPeriodReason(current => ({ ...current, [periodMonth]: '' }));
    setNotice(`Periode ${monthNames[periodMonth - 1]} ${periodYear} diperbarui.`);
    await load();
  }

  async function saveSettings(event: FormEvent) {
    event.preventDefault();
    await submitRpc('save_organization_finance_settings', {
      p_legal_name: settings.legal_name,
      p_tax_registration_number: settings.tax_registration_number,
      p_tax_country_code: settings.tax_country_code,
      p_base_currency: settings.base_currency,
      p_timezone: settings.timezone,
      p_fiscal_year_start_month: Number(settings.fiscal_year_start_month),
    }, 'Preferensi organisasi berhasil disimpan.', 'Simpan pengaturan ke Supabase?');
  }

  async function submitHelpRequest(event: FormEvent) {
    event.preventDefault();
    const saved = await submitRpc('create_finance_help_request', {
      p_subject: helpForm.subject,
      p_description: helpForm.description,
    }, 'Permintaan bantuan tersimpan untuk ditindaklanjuti administrator organisasi.', 'Kirim permintaan bantuan ke database organisasi?');
    if (saved) setHelpForm({ subject: '', description: '' });
  }

  async function changeHelpRequestStatus(requestId: string, status: string) {
    await submitRpc('set_finance_help_request_status', {
      p_request_id: requestId, p_status: status,
    }, 'Status permintaan bantuan diperbarui.', 'Simpan perubahan status permintaan bantuan?');
  }

  const filteredAuditEntries = useMemo(() => auditEntries.filter(entry => {
    const entryDate = entry.created_at.slice(0, 10);
    return (auditAction === 'all' || entry.action === auditAction)
      && (!auditTable || entry.table_name === auditTable)
      && (!auditFrom || entryDate >= auditFrom)
      && (!auditTo || entryDate <= auditTo);
  }), [auditAction, auditEntries, auditFrom, auditTable, auditTo]);
  const auditTables = useMemo(() => [...new Set(auditEntries.map(entry => entry.table_name))].sort(), [auditEntries]);
  const taxAccountOptions = accounts.filter(account => (!dimensionRules.some(rule => rule.account_id === account.id) || account.id === taxForm.tax_account_id)
    && (taxForm.tax_type === 'purchase' ? ['asset','liability'].includes(account.category) : account.category === 'liability'));
  const monthPeriods = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    return periods.find(period => period.period_month === month) || {
      period_year: periodYear, period_month: month, status: 'open', locked_at: null, lock_reason: null, locked_by: null,
    };
  });

  const titles: Record<GovernanceModule, { title: string; description: string }> = {
    tax: { title: 'Tax engine', description: 'Konfigurasi pajak dan ringkasan pajak transaksi AP/AR yang sudah disetujui.' },
    period: { title: 'Period lock', description: 'Tutup buku bertahap dengan validasi status, alasan, dan jejak perubahan.' },
    audit: { title: 'Audit log', description: 'Telusuri perubahan data keuangan yang dicatat database organisasi.' },
    settings: { title: 'Pengaturan', description: 'Kelola preferensi keuangan, identitas pajak, mata uang, dan periode fiskal organisasi.' },
    help: { title: 'Pusat bantuan', description: 'Baca panduan modul dan kirim permintaan bantuan ke administrator organisasi.' },
  };
  const page = titles[moduleId];

  return <div className="content finance-workflow governance-workspace">
    <div className="page-heading"><div><p className="eyebrow">PAJAK &amp; GOVERNANCE · SUPABASE</p><h1>{page.title}</h1><p className="muted">{page.description}</p></div><button type="button" className="secondary-btn" onClick={() => void load()} disabled={loading || saving}>Muat ulang</button></div>
    <div className="setup-banner workflow-simulation-banner"><span><b>Kontrol organisasi aktif</b><small>Semua konfigurasi dan riwayat dibatasi ke organisasi pengguna. Perubahan disimpan melalui RPC yang memvalidasi akses dan aturan database.</small></span></div>
    {errorMessage && <div className="notice form-notice" role="alert">{errorMessage}</div>}
    {notice && <div className="workflow-success" role="status">{notice}</div>}
    {loading ? <section className="panel module-empty">Memuat data governance dari Supabase…</section> : <>
      {moduleId === 'tax' && <TaxModule
        accounts={taxAccountOptions} codes={taxCodes} summary={summary} year={taxYear} month={taxMonth}
        form={taxForm} editingId={editingTaxId} saving={saving}
        onYear={setTaxYear} onMonth={setTaxMonth} onForm={setTaxForm} onSave={saveTaxCode}
        onEdit={editTaxCode} onClear={clearTaxForm} onToggle={changeTaxCodeStatus}
      />}
      {moduleId === 'period' && <PeriodModule
        year={periodYear} periods={monthPeriods} events={periodEvents} reason={periodReason}
        saving={saving} onYear={setPeriodYear}
        onReason={(month, reason) => setPeriodReason(current => ({ ...current, [month]: reason }))}
        onInitialize={initializeYear} onStatus={setPeriodStatus}
      />}
      {moduleId === 'audit' && <AuditModule
        entries={filteredAuditEntries} tableNames={auditTables} action={auditAction}
        table={auditTable} from={auditFrom} to={auditTo} expandedId={expandedAuditId}
        onAction={setAuditAction} onTable={setAuditTable} onFrom={setAuditFrom} onTo={setAuditTo}
        onExpand={id => setExpandedAuditId(current => current === id ? null : id)}
      />}
      {moduleId === 'settings' && <SettingsModule
        settings={settings} organizationName={organizationName} saving={saving}
        onSettings={setSettings} onSubmit={saveSettings}
      />}
      {moduleId === 'help' && <HelpModule
        articles={articles} requests={requests} form={helpForm} saving={saving} isAdmin={isOrgAdmin}
        onForm={setHelpForm} onSubmit={submitHelpRequest} onStatus={changeHelpRequestStatus}
      />}
    </>}
  </div>;
}

function TaxModule({
  accounts, codes, summary, year, month, form, editingId, saving,
  onYear, onMonth, onForm, onSave, onEdit, onClear, onToggle,
}: {
  accounts: Account[]; codes: TaxCode[]; summary: TaxSummary[]; year: number; month: number;
  form: TaxForm;
  editingId: string; saving: boolean; onYear: (year: number) => void; onMonth: (month: number) => void;
  onForm: (form: TaxForm) => void; onSave: (event: FormEvent) => void;
  onEdit: (code: TaxCode) => void; onClear: () => void; onToggle: (code: TaxCode) => void;
}) {
  const totalPurchase = summary.filter(row => row.tax_type === 'purchase').reduce((total, row) => total + Number(row.tax_amount), 0);
  const totalSales = summary.filter(row => row.tax_type === 'sales').reduce((total, row) => total + Number(row.tax_amount), 0);
  return <>
    <div className="metric-grid governance-metrics">
      <Metric label="Pajak masukan" value={currency(totalPurchase)} note="Transaksi AP disetujui"/>
      <Metric label="Pajak keluaran" value={currency(totalSales)} note="Transaksi AR disetujui"/>
      <Metric label="Perkiraan selisih" value={currency(totalSales - totalPurchase)} note="Keluaran dikurangi masukan"/>
      <Metric label="Kode pajak aktif" value={String(codes.filter(code => code.is_active).length)} note={`${codes.length} kode terdaftar`}/>
    </div>
    <div className="governance-columns">
      <section className="panel workflow-panel"><PanelHeading title={editingId ? 'Ubah kode pajak' : 'Tambah kode pajak'} subtitle="Jenis dan akun pajak divalidasi sebelum disimpan."/>
        <form className="workflow-form governance-form" onSubmit={onSave}>
          <label>Kode<input required maxLength={32} value={form.code} onChange={event => onForm({ ...form, code: event.target.value })}/></label>
          <label>Nama<input required maxLength={120} value={form.name} onChange={event => onForm({ ...form, name: event.target.value })}/></label>
          <label>Jenis<select value={form.tax_type} onChange={event => onForm({ ...form, tax_type: event.target.value, tax_account_id: '' })}>
            <option value="sales">Pajak keluaran · Sales</option><option value="purchase">Pajak masukan · Purchase</option><option value="withholding">Pajak potong · Withholding</option>
          </select></label>
          <label>Tarif (%)<input type="number" min="0" max="100" step="0.0001" required value={form.rate} onChange={event => onForm({ ...form, rate: event.target.value })}/></label>
          <label>Akun pajak<select required value={form.tax_account_id} onChange={event => onForm({ ...form, tax_account_id: event.target.value })}>
            <option value="">Pilih akun GL</option>{accounts.map(account => <option value={account.id} key={account.id}>{account.code} · {account.name}</option>)}
          </select></label>
          <div className="governance-form-actions"><button className="primary-btn compact" disabled={saving}>{editingId ? 'Simpan perubahan' : 'Tambah kode'}</button>{editingId && <button type="button" className="secondary-btn" onClick={onClear}>Batal ubah</button>}</div>
        </form>
      </section>
      <section className="panel workflow-panel"><PanelHeading title="Ringkasan pajak transaksi" subtitle="Nilai mengikuti tagihan/invoice yang telah disetujui pada periode terpilih."/>
        <div className="governance-period-pickers"><label>Tahun<input type="number" min="1900" max="9999" value={year} onChange={event => onYear(Number(event.target.value))}/></label><label>Bulan<select value={month} onChange={event => onMonth(Number(event.target.value))}>{monthNames.map((name, index) => <option value={index + 1} key={name}>{name}</option>)}</select></label></div>
        <DataTable columns={['Jenis','Kode','Tarif','Dasar pengenaan','Pajak','Dokumen']} rows={summary.map(row => [statusLabel[row.tax_type] || row.tax_type,row.tax_code,`${row.rate}%`,currency(Number(row.taxable_base)),currency(Number(row.tax_amount)),row.document_count])}/>
        <p className="governance-footnote">Ringkasan ini bukan SPT dan belum memuat pajak potong atau rekonsiliasi fiskal.</p>
      </section>
    </div>
    <section className="panel workflow-panel governance-table"><PanelHeading title="Master kode pajak" subtitle="Kode nonaktif tetap tersimpan untuk menjaga referensi transaksi historis."/>
      <DataTable columns={['Kode','Nama','Jenis','Tarif','Akun GL','Status','Aksi']} rows={codes.map(code => {
        const account = accounts.find(row => row.id === code.tax_account_id);
        return [code.code,code.name,statusLabel[code.tax_type] || code.tax_type,`${code.rate}%`,account ? `${account.code} · ${account.name}` : 'Akun tersimpan',code.is_active ? 'Aktif' : 'Nonaktif',
          <span className="governance-actions" key={code.id}><button className="text-btn" type="button" onClick={() => onEdit(code)}>Ubah</button><button className="text-btn" type="button" onClick={() => onToggle(code)}>{code.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button></span>];
      })}/>
    </section>
  </>;
}

function PeriodModule({
  year, periods, events, reason, saving, onYear, onReason, onInitialize, onStatus,
}: {
  year: number; periods: Period[]; events: PeriodEvent[]; reason: Record<number, string>; saving: boolean;
  onYear: (year: number) => void; onReason: (month: number, reason: string) => void;
  onInitialize: () => void; onStatus: (month: number, status: string) => void;
}) {
  return <>
    <section className="panel workflow-panel governance-panel">
      <div className="panel-head"><div><h2>Kontrol periode bulanan</h2><p>Transisi harus berurutan; hanya periode open yang dapat menerima jurnal baru.</p></div>
        <div className="governance-year-control"><label>Tahun buku<input type="number" min="1900" max="9999" value={year} onChange={event => onYear(Number(event.target.value))}/></label><button className="secondary-btn" type="button" onClick={onInitialize} disabled={saving}>Siapkan 12 bulan</button></div>
      </div>
      <div className="governance-lock-warning"><b>Alur bertingkat</b><span>open → review → soft lock → hard lock → ditutup. Pembukaan kembali harus dilakukan satu tingkat setiap kali; membuka periode yang sudah ditutup hanya dapat dilakukan admin.</span></div>
      <div className="table-wrap"><table><thead><tr><th>PERIODE</th><th>STATUS</th><th>LOCK TERAKHIR</th><th>ALASAN BARU</th><th>AKSI</th></tr></thead><tbody>
        {periods.map(period => {
          const nextStatus: Record<string, string> = { open: 'review', review: 'soft_locked', soft_locked: 'hard_locked', hard_locked: 'closed', closed: 'hard_locked' };
          const reverseStatus: Record<string, string> = { review: 'open', soft_locked: 'review', hard_locked: 'soft_locked' };
          return <tr key={period.period_month}>
            <td>{monthNames[period.period_month - 1]} {year}</td><td><span className={`period-status period-${period.status}`}>{statusLabel[period.status] || period.status}</span></td>
            <td>{period.locked_at ? new Date(period.locked_at).toLocaleString('id-ID') : '—'}{period.lock_reason && <small className="period-lock-reason">{period.lock_reason}</small>}</td>
            <td><input className="period-reason-input" required minLength={5} value={reason[period.period_month] || ''} placeholder="Alasan minimal 5 karakter" onChange={event => onReason(period.period_month,event.target.value)}/></td>
            <td><div className="governance-actions">
              <button className="text-btn" type="button" disabled={saving || period.status === 'closed'} onClick={() => void onStatus(period.period_month,nextStatus[period.status])}>Lanjut: {statusLabel[nextStatus[period.status]]}</button>
              {reverseStatus[period.status] && <button className="text-btn" type="button" disabled={saving} onClick={() => void onStatus(period.period_month,reverseStatus[period.status])}>Buka 1 tingkat</button>}
              {period.status === 'closed' && <button className="text-btn" type="button" disabled={saving} onClick={() => void onStatus(period.period_month,'hard_locked')}>Buka kembali ke hard lock</button>}
            </div></td>
          </tr>;
        })}
      </tbody></table></div>
    </section>
    <section className="panel workflow-panel governance-table"><PanelHeading title="Riwayat perubahan periode" subtitle={`${events.length} perubahan terbaru untuk ${year}`}/>
      <DataTable columns={['Waktu','Periode','Sebelum','Sesudah','Alasan','Pengguna']} rows={events.map(event => [new Date(event.changed_at).toLocaleString('id-ID'),`${monthNames[event.period_month - 1]} ${event.period_year}`,statusLabel[event.previous_status] || event.previous_status,statusLabel[event.new_status] || event.new_status,event.reason,shortId(event.changed_by)])}/>
    </section>
  </>;
}

function AuditModule({
  entries, tableNames, action, table, from, to, expandedId, onAction, onTable, onFrom, onTo, onExpand,
}: {
  entries: AuditEntry[]; tableNames: string[]; action: string; table: string; from: string; to: string; expandedId: number | null;
  onAction: (action: string) => void; onTable: (table: string) => void; onFrom: (date: string) => void; onTo: (date: string) => void;
  onExpand: (id: number) => void;
}) {
  return <section className="panel workflow-panel governance-panel">
    <div className="panel-head"><div><h2>Jejak perubahan</h2><p>500 catatan terbaru tersedia; hasil dibatasi oleh hak akses organisasi pada Supabase.</p></div><span className="module-record-count">{entries.length} catatan</span></div>
    <div className="governance-filters">
      <label>Aksi<select value={action} onChange={event => onAction(event.target.value)}><option value="all">Semua aksi</option><option value="INSERT">Tambah</option><option value="UPDATE">Ubah</option><option value="DELETE">Hapus</option></select></label>
      <label>Tabel<select value={table} onChange={event => onTable(event.target.value)}><option value="">Semua tabel</option>{tableNames.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>Dari tanggal<input type="date" value={from} onChange={event => onFrom(event.target.value)}/></label>
      <label>Sampai tanggal<input type="date" value={to} onChange={event => onTo(event.target.value)}/></label>
    </div>
    <div className="table-wrap"><table><thead><tr><th>WAKTU</th><th>AKSI</th><th>TABEL</th><th>RECORD</th><th>ACTOR</th><th>DETAIL</th></tr></thead><tbody>
      {entries.length ? entries.map(entry => <AuditRow key={entry.id} entry={entry} expanded={expandedId === entry.id} onExpand={() => onExpand(entry.id)}/>) : empty('Belum ada catatan yang cocok dengan filter.')}
    </tbody></table></div>
  </section>;
}

function AuditRow({ entry, expanded, onExpand }: { entry: AuditEntry; expanded: boolean; onExpand: () => void }) {
  return <>
    <tr><td>{new Date(entry.created_at).toLocaleString('id-ID')}</td><td>{statusLabel[entry.action] || entry.action}</td><td>{entry.table_name}</td><td>{entry.record_id ? shortId(entry.record_id) : '—'}</td><td>{entry.actor_id ? shortId(entry.actor_id) : 'Sistem'}</td><td><button className="text-btn" type="button" onClick={onExpand}>{expanded ? 'Tutup' : 'Lihat perubahan'}</button></td></tr>
    {expanded && <tr><td colSpan={6}><div className="audit-json-columns"><div><b>Sebelum</b><pre>{entry.before_data ? JSON.stringify(entry.before_data,null,2) : '—'}</pre></div><div><b>Sesudah</b><pre>{entry.after_data ? JSON.stringify(entry.after_data,null,2) : '—'}</pre></div></div></td></tr>}
  </>;
}

function SettingsModule({
  settings, organizationName, saving, onSettings, onSubmit,
}: {
  settings: FinanceSettings; organizationName: string; saving: boolean; onSettings: (settings: FinanceSettings) => void; onSubmit: (event: FormEvent) => void;
}) {
  return <div className="governance-columns">
    <section className="panel workflow-panel"><PanelHeading title="Preferensi keuangan organisasi" subtitle="Nilai ini menjadi default modul keuangan dan dapat diubah admin/finance."/>
      <form className="workflow-form governance-form" onSubmit={onSubmit}>
        <label>Nama legal<input required maxLength={180} value={settings.legal_name} onChange={event => onSettings({ ...settings, legal_name: event.target.value })}/></label>
        <label>NPWP / nomor registrasi pajak<input maxLength={80} value={settings.tax_registration_number} onChange={event => onSettings({ ...settings, tax_registration_number: event.target.value })}/></label>
        <label>Kode negara pajak<input required minLength={2} maxLength={2} pattern="[A-Za-z]{2}" value={settings.tax_country_code} onChange={event => onSettings({ ...settings, tax_country_code: event.target.value.toUpperCase() })}/></label>
        <label>Mata uang dasar<input required minLength={3} maxLength={3} pattern="[A-Za-z]{3}" value={settings.base_currency} onChange={event => onSettings({ ...settings, base_currency: event.target.value.toUpperCase() })}/></label>
        <label>Zona waktu<select value={settings.timezone} onChange={event => onSettings({ ...settings, timezone: event.target.value })}>{['Asia/Jakarta','Asia/Makassar','Asia/Jayapura','UTC','Asia/Singapore'].map(zone => <option key={zone}>{zone}</option>)}</select></label>
        <label>Bulan awal tahun fiskal<select value={settings.fiscal_year_start_month} onChange={event => onSettings({ ...settings, fiscal_year_start_month: Number(event.target.value) })}>{monthNames.map((month,index) => <option value={index + 1} key={month}>{month}</option>)}</select></label>
        <button className="primary-btn compact" disabled={saving}>Simpan pengaturan</button>
      </form>
    </section>
    <section className="panel workflow-panel governance-panel"><PanelHeading title="Informasi workspace" subtitle="Identitas workspace disimpan di database organisasi."/>
      <div className="settings-summary"><p><span>Nama workspace</span><b>{organizationName || 'Belum tersedia'}</b></p><p><span>Nama legal terdaftar</span><b>{settings.legal_name || 'Belum diatur'}</b></p><p><span>Mata uang dasar</span><b>{settings.base_currency}</b></p><p><span>Awal tahun fiskal</span><b>{monthNames[settings.fiscal_year_start_month - 1]}</b></p><p className="governance-footnote">Perubahan preferensi tidak mengubah mata uang, tarif, atau tanggal transaksi historis.</p></div>
    </section>
  </div>;
}

function HelpModule({
  articles, requests, form, saving, isAdmin, onForm, onSubmit, onStatus,
}: {
  articles: HelpArticle[]; requests: HelpRequest[];   form: HelpForm; saving: boolean;
  isAdmin: boolean; onForm: (form: HelpForm) => void; onSubmit: (event: FormEvent) => void;
  onStatus: (id: string, status: string) => void;
}) {
  return <>
    <div className="governance-columns">
      <section className="panel workflow-panel"><PanelHeading title="Panduan penggunaan" subtitle="Artikel ringkas tersimpan pada katalog bantuan Supabase."/>
        <div className="help-articles">{articles.map(article => <article className="help-article" key={article.id}><span>{article.category}</span><h3>{article.title}</h3><p>{article.content}</p></article>)}</div>
      </section>
      <section className="panel workflow-panel"><PanelHeading title="Kirim permintaan bantuan" subtitle="Permintaan tersimpan untuk administrator organisasi; jangan sertakan password atau token."/>
        <form className="workflow-form governance-form" onSubmit={onSubmit}>
          <label>Subjek<input required minLength={4} maxLength={160} value={form.subject} onChange={event => onForm({ ...form, subject: event.target.value })}/></label>
          <label>Deskripsi<textarea required minLength={10} maxLength={5000} rows={6} value={form.description} onChange={event => onForm({ ...form, description: event.target.value })}/></label>
          <button className="primary-btn compact" disabled={saving}>Kirim permintaan</button>
        </form>
      </section>
    </div>
    <section className="panel workflow-panel governance-table"><PanelHeading title="Permintaan bantuan terbaru" subtitle="Daftar permintaan yang tercatat untuk organisasi ini."/>
      <DataTable columns={['Dibuat','Subjek','Status','Deskripsi',...(isAdmin ? ['Aksi'] : [])]} rows={requests.map(request => [
        new Date(request.created_at).toLocaleString('id-ID'),request.subject,statusLabel[request.status] || request.status,request.description,
        ...(isAdmin ? [<select key={request.id} aria-label={`Status bantuan ${request.subject}`} value={request.status} onChange={event => onStatus(request.id,event.target.value)}>
          <option value="open">Terbuka</option><option value="in_progress">Diproses</option><option value="resolved">Selesai</option><option value="closed">Ditutup</option>
        </select>] : []),
      ])}/>
    </section>
  </>;
}

function PanelHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return <div className="panel-head"><div><h2>{title}</h2><p>{subtitle}</p></div></div>;
}

function DataTable({ columns, rows }: { columns: string[]; rows: React.ReactNode[][] }) {
  return <div className="table-wrap"><table><thead><tr>{columns.map(column => <th key={column}>{column.toUpperCase()}</th>)}</tr></thead><tbody>
    {rows.length ? rows.map((row,index) => <tr key={index}>{row.map((cell,cellIndex) => <td key={cellIndex}>{cell === null || cell === undefined || cell === '' ? '—' : cell}</td>)}</tr>) : empty('Belum ada data untuk ditampilkan.')}
  </tbody></table></div>;
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="metric-card"><div className="metric-top"><span className="metric-label">{label}</span><span className="metric-period">SUPABASE</span></div><div className="metric-value">{value}</div><div className="metric-foot">{note}</div></div>;
}

function currency(value: number) {
  return new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(Number.isFinite(value) ? value : 0);
}

function shortId(value: string) {
  return value.length > 12 ? `${value.slice(0,8)}…` : value;
}
