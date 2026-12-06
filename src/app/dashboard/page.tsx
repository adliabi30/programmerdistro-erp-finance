'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Activity, ArrowDownLeft, ArrowUpRight, BookOpen, Building2, CalendarClock, ChevronDown, CircleDollarSign, CircleHelp, FileDown, Landmark, LayoutDashboard, LogOut, Menu, Package, Percent, Plus, Repeat, RotateCcw, ScrollText, Search, Settings2, ShieldCheck, Tags, Wallet, Workflow, X } from 'lucide-react';
import { Account, isConfigured, Journal, money, supabase } from '@/lib/supabase';
import ModuleWorkspace, { type ModuleId } from './module-workspace';
import FinanceWorkflows, { type WorkflowModule } from './finance-workflows';
import ApprovalMaster from './approval-master';
import SuperAdminUsers from './super-admin-users';
import OrganizationMaster from './organization-master';
import OperationsWorkspace, { type OperationsModule } from './operations-workspace';
import GovernanceWorkspace, { type GovernanceModule } from './governance-workspace';

type LineDraft = { account_id: string; description: string; debit: string; credit: string; dimensions: Record<string, string> };
type FinanceMember = { user_id: string; email: string; role: string; can_check: boolean; can_approve: boolean };
type RequiredDimensionRule = { account_id: string; dimension_id: string; is_required: boolean };
type JournalDimension = { id: string; name: string };
type JournalDimensionValue = { id: string; dimension_id: string; code: string; name: string };
type SummaryValue = number | string;
type DashboardSummaryRow = {
  month_key: string;
  total_debit: SummaryValue;
  total_credit: SummaryValue;
  revenue: SummaryValue;
  cogs: SummaryValue;
  operating_expense: SummaryValue;
  month_revenue: SummaryValue;
  month_expense: SummaryValue;
};
type ReportMonth = { key: string; label: string; revenue: number; expense: number };
type SuperAdminCheck = { isSuperAdmin: boolean; error?: string };
const blankLine = (): LineDraft => ({ account_id: '', description: '', debit: '', credit: '', dimensions: {} });
const isoToday = () => new Date().toISOString().slice(0, 10);
async function checkSuperAdminAccess(accessToken: string): Promise<SuperAdminCheck> {
  try {
    const response = await fetch('/api/super-admin/organizations', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });
    if (response.status === 403) return { isSuperAdmin: false };
    const result = await response.json() as { error?: string };
    if (!response.ok) return { isSuperAdmin: false, error: result.error || `HTTP ${response.status}` };
    return { isSuperAdmin: true };
  } catch (error) {
    return {
      isSuperAdmin: false,
      error: error instanceof Error ? error.message : 'Gagal memeriksa akses super admin.',
    };
  }
}
const isSummaryRow = (value: unknown): value is DashboardSummaryRow => {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  const numericFields = ['total_debit', 'total_credit', 'revenue', 'cogs', 'operating_expense', 'month_revenue', 'month_expense'];
  return typeof row.month_key === 'string'
    && /^\d{4}-\d{2}$/.test(row.month_key)
    && numericFields.every(field => (typeof row[field] === 'number' && Number.isFinite(row[field])) || (typeof row[field] === 'string' && Number.isFinite(Number(row[field]))));
};

export default function DashboardPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [journals, setJournals] = useState<Journal[]>([]);
  const [reportMonths, setReportMonths] = useState<ReportMonth[]>([]);
  const [balances, setBalances] = useState({ debit: 0, credit: 0, revenue: 0, cogs: 0, expense: 0 });
  const [loading, setLoading] = useState(true);
  const [dataReady, setDataReady] = useState(false);
  const [setupMessage, setSetupMessage] = useState('');
  const [showJournal, setShowJournal] = useState(false);
  const [memo, setMemo] = useState('');
  const [date, setDate] = useState(isoToday());
  const [lines, setLines] = useState<LineDraft[]>([blankLine(), blankLine()]);
  const [saving, setSaving] = useState(false);
  const [loadingJournalReferences, setLoadingJournalReferences] = useState(false);
  const [formMessage, setFormMessage] = useState('');
  const [financeMembers, setFinanceMembers] = useState<FinanceMember[]>([]);
  const [requiredDimensionRules, setRequiredDimensionRules] = useState<RequiredDimensionRule[]>([]);
  const [journalDimensions, setJournalDimensions] = useState<JournalDimension[]>([]);
  const [journalDimensionValues, setJournalDimensionValues] = useState<JournalDimensionValue[]>([]);
  const [makerUserId, setMakerUserId] = useState('');
  const [checkerId, setCheckerId] = useState('');
  const [approverId, setApproverId] = useState('');
  const [query, setQuery] = useState('');
  const [activeModule, setActiveModule] = useState<'overview' | ModuleId>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isOperationsOpen, setIsOperationsOpen] = useState(true);
  const [isGovernanceOpen, setIsGovernanceOpen] = useState(true);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [isOrganizationAdmin, setIsOrganizationAdmin] = useState(false);
  const [organizationRole, setOrganizationRole] = useState('');
  const [superAdminStatusError, setSuperAdminStatusError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setDataReady(false);
    setSetupMessage('');
    if (!supabase) { setSetupMessage('Database belum terhubung. Isi environment variables Supabase dan jalankan seluruh migrasi SQL.'); setLoading(false); return; }
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError?.name === 'AuthSessionMissingError' || (!authError && !auth.user)) {
      router.replace('/login');
      return;
    }
    if (authError) { setSetupMessage(`Gagal memverifikasi sesi Supabase: ${authError.message}`); setLoading(false); return; }
    if (!auth.user) { router.replace('/login'); return; }
    setEmail(auth.user.email || '');
    const [accountResult, journalResult, summaryResult, membershipResult] = await Promise.all([
      supabase.from('accounts').select('id,code,name,category,normal_side').eq('is_active', true).eq('is_posting', true).order('code'),
      supabase.from('journal_entries').select('id,journal_no,memo,entry_date,status,created_at').order('entry_date', { ascending: false }).limit(8),
      supabase.rpc('get_dashboard_summary'),
      supabase.from('memberships').select('role').eq('user_id', auth.user.id).order('created_at').limit(1).maybeSingle(),
    ]);
    const queryErrors = [
      accountResult.error ? `Bagan akun: ${accountResult.error.message}` : '',
      journalResult.error ? `Jurnal: ${journalResult.error.message}` : '',
      summaryResult.error ? `Ringkasan: ${summaryResult.error.message}` : '',
      membershipResult.error ? `Hak anggota: ${membershipResult.error.message}` : '',
    ].filter(Boolean);
    if (queryErrors.length) {
      setSetupMessage(`Data belum berhasil dimuat dari Supabase. ${queryErrors.join(' ')}`);
      setLoading(false);
      return;
    }
    const rawSummary: unknown = summaryResult.data;
    const summaryRows = Array.isArray(rawSummary) ? rawSummary.filter(isSummaryRow) : [];
    if (!Array.isArray(rawSummary) || summaryRows.length !== 6 || summaryRows.length !== rawSummary.length) {
      setSetupMessage('Format ringkasan Supabase tidak sesuai. Pastikan migrasi dashboard_summary sudah diterapkan.');
      setLoading(false);
      return;
    }
    const summary = summaryRows[0];
    setAccounts(accountResult.data || []);
    setJournals(journalResult.data || []);
    const memberRole = membershipResult.data?.role || '';
    setOrganizationRole(memberRole);
    setIsOrganizationAdmin(memberRole === 'admin');
    setBalances({
      debit: Number(summary.total_debit),
      credit: Number(summary.total_credit),
      revenue: Number(summary.revenue),
      cogs: Number(summary.cogs),
      expense: Number(summary.cogs) + Number(summary.operating_expense),
    });
    setReportMonths(summaryRows.map(row => ({
      key: row.month_key,
      label: new Date(Number(row.month_key.slice(0, 4)), Number(row.month_key.slice(5, 7)) - 1, 1).toLocaleDateString('id-ID', { month: 'short' }),
      revenue: Number(row.month_revenue),
      expense: Number(row.month_expense),
    })));
    setDataReady(true);
    setLoading(false);
  }, [router]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let active = true;
    async function checkAccess() {
      if (!supabase) return;
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        if (active) setSuperAdminStatusError(error.message);
        return;
      }
      if (!data.session) return;
      const result = await checkSuperAdminAccess(data.session.access_token);
      if (!active) return;
      setIsSuperAdmin(result.isSuperAdmin);
      setSuperAdminStatusError(result.error || '');
    }
    void checkAccess();
    return () => { active = false; };
  }, []);
  const totals = useMemo(() => lines.reduce((a, l) => ({ debit: a.debit + Number(l.debit || 0), credit: a.credit + Number(l.credit || 0) }), { debit: 0, credit: 0 }), [lines]);
  const filtered = journals.filter(j => `${j.journal_no} ${j.memo}`.toLowerCase().includes(query.toLowerCase()));
  const report = useMemo(() => ({ months: reportMonths, cogs: balances.cogs, operatingExpense: balances.expense - balances.cogs }), [reportMonths, balances]);
  const reportMax = Math.max(1, ...report.months.flatMap(month => [month.revenue, month.expense]));
  const totalReportedExpenses = report.cogs + report.operatingExpense;
  const cogsShare = totalReportedExpenses ? (report.cogs / totalReportedExpenses) * 100 : 0;
  const checkerCandidates = financeMembers.filter(member => member.can_check && member.user_id !== makerUserId && member.user_id !== approverId);
  const approverCandidates = financeMembers.filter(member => member.can_approve && member.user_id !== makerUserId && member.user_id !== checkerId);
  const eligibleCheckers = financeMembers.filter(member => member.can_check && member.user_id !== makerUserId);
  const eligibleApprovers = financeMembers.filter(member => member.can_approve && member.user_id !== makerUserId);
  const hasDistinctApprovalPair = eligibleCheckers.some(checker =>
    eligibleApprovers.some(approver => approver.user_id !== checker.user_id)
  );
  const approvalSetupMessage = !eligibleCheckers.length && !eligibleApprovers.length
    ? 'Belum ada anggota aktif lain yang diberi hak Checker atau Approver.'
    : !eligibleCheckers.length
      ? 'Belum ada anggota aktif lain yang diberi hak Checker.'
      : !eligibleApprovers.length
        ? 'Belum ada anggota aktif lain yang diberi hak Approver.'
        : !hasDistinctApprovalPair
          ? 'Checker dan Approver saat ini hanya diaktifkan untuk orang yang sama. Alur ini membutuhkan dua anggota berbeda.'
          : '';
  const navigationGroups: { title: string; items: { id: 'overview' | ModuleId; label: string; icon: React.ReactNode }[] }[] = [
    { title: 'UTAMA', items: [{ id: 'overview' as const, label: 'Ringkasan', icon: <LayoutDashboard size={17}/> }] },
    { title: 'BUKU BESAR & JURNAL', items: [
      { id: 'journals' as const, label: 'Jurnal', icon: <BookOpen size={17}/> },
      { id: 'coa' as const, label: 'CoA multi-level', icon: <Wallet size={17}/> },
      { id: 'dimensions' as const, label: 'Mandatory dimensions', icon: <Tags size={17}/> },
      { id: 'recurring' as const, label: 'Recurring journal', icon: <Repeat size={17}/> },
      { id: 'accrual' as const, label: 'Accrual & auto-reversal', icon: <RotateCcw size={17}/> },
      { id: 'approval' as const, label: 'Maker · Checker · Approver', icon: <Workflow size={17}/> },
    ] },
    { title: 'DATA MASTER', items: [
      { id: 'approval-master' as const, label: 'Data Master Pengguna', icon: <ShieldCheck size={17}/> },
    ] },
    { title: 'OPERASIONAL', items: [
      { id: 'ap' as const, label: 'Hutang usaha · AP', icon: <CircleDollarSign size={17}/> },
      { id: 'ar' as const, label: 'Piutang usaha · AR', icon: <ArrowDownLeft size={17}/> },
      { id: 'cash' as const, label: 'Cash & Bank', icon: <Landmark size={17}/> },
      { id: 'inventory' as const, label: 'Inventory', icon: <Package size={17}/> },
      { id: 'assets' as const, label: 'Fixed assets', icon: <Activity size={17}/> },
    ] },
    { title: 'PAJAK & GOVERNANCE', items: [
      { id: 'tax' as const, label: 'Tax engine', icon: <Percent size={17}/> },
      { id: 'period' as const, label: 'Period lock', icon: <CalendarClock size={17}/> },
      { id: 'audit' as const, label: 'Audit log', icon: <ScrollText size={17}/> },
      { id: 'settings' as const, label: 'Pengaturan', icon: <Settings2 size={17}/> },
      { id: 'help' as const, label: 'Pusat bantuan', icon: <CircleHelp size={17}/> },
    ] },
    { title: 'SUPER ADMIN', items: isSuperAdmin ? [
      { id: 'organization-master' as const, label: 'Data Master Organisasi', icon: <Building2 size={17}/> },
      { id: 'super-admin' as const, label: 'Tambah Pengguna', icon: <ShieldCheck size={17}/> },
    ] : [] },
  ];

  async function logout() { await supabase?.auth.signOut(); router.replace('/login'); }
  async function openJournalForm() {
    setFormMessage('');
    setCheckerId('');
    setApproverId('');
    setShowJournal(true);
    setLoadingJournalReferences(true);
    setSaving(true);
    if (!supabase) {
      setFormMessage('Supabase belum dikonfigurasi.');
      setLoadingJournalReferences(false);
      setSaving(false);
      return;
    }
    const [userResult, membersResult, rulesResult, dimensionsResult, valuesResult] = await Promise.all([
      supabase.auth.getUser(),
      supabase.rpc('get_finance_approval_members'),
      supabase.from('account_dimension_rules').select('account_id,dimension_id,is_required').eq('is_required', true),
      supabase.from('dimensions').select('id,name').eq('is_active', true),
      supabase.from('dimension_values').select('id,dimension_id,code,name').eq('is_active', true),
    ]);
    const errors = [userResult.error?.message, membersResult.error?.message, rulesResult.error?.message, dimensionsResult.error?.message, valuesResult.error?.message].filter(Boolean);
    if (errors.length || !userResult.data.user) {
      setFormMessage(`Referensi maker-checker/dimensi tidak tersedia: ${errors.join(' · ') || 'Sesi pengguna tidak ditemukan.'}`);
      setLoadingJournalReferences(false);
      setSaving(false);
      return;
    }
    setMakerUserId(userResult.data.user.id);
    setFinanceMembers((membersResult.data || []) as FinanceMember[]);
    setRequiredDimensionRules((rulesResult.data || []) as RequiredDimensionRule[]);
    setJournalDimensions((dimensionsResult.data || []) as JournalDimension[]);
    setJournalDimensionValues((valuesResult.data || []) as JournalDimensionValue[]);
    setLoadingJournalReferences(false);
    setSaving(false);
  }
  async function createJournal(e: React.FormEvent) {
    e.preventDefault(); setFormMessage('');
    if (!supabase) return;
    if (Math.round(totals.debit * 100) !== Math.round(totals.credit * 100) || totals.debit <= 0) { setFormMessage('Total debit dan kredit harus sama dan lebih besar dari nol.'); return; }
    if (lines.some(l => !l.account_id || (!Number(l.debit) && !Number(l.credit)))) { setFormMessage('Pilih akun dan isi debit atau kredit di setiap baris.'); return; }
    if (!checkerId || !approverId || checkerId === approverId || checkerId === makerUserId || approverId === makerUserId) { setFormMessage('Pilih checker dan approver yang berbeda dari maker dan satu sama lain.'); return; }
    if (lines.some(line => requiredDimensionRules.filter(rule => rule.account_id === line.account_id).some(rule => !line.dimensions[rule.dimension_id]))) { setFormMessage('Lengkapi mandatory dimension pada semua baris jurnal.'); return; }
    setSaving(true);
    const { error } = await supabase.rpc('create_journal_draft', {
      p_entry_date: date,
      p_memo: memo,
      p_checker_id: checkerId,
      p_approver_id: approverId,
      p_lines: lines.map(line => ({
        account_id: line.account_id,
        description: line.description,
        debit: Number(line.debit || 0),
        credit: Number(line.credit || 0),
        dimensions: requiredDimensionRules.filter(rule => rule.account_id === line.account_id).map(rule => ({
          dimension_id: rule.dimension_id,
          value_id: line.dimensions[rule.dimension_id],
        })),
      })),
    });
    setSaving(false);
    if (error) { setFormMessage(error.message); return; }
    setShowJournal(false); setMemo(''); setLines([blankLine(), blankLine()]); setCheckerId(''); setApproverId(''); await load();
  }

  return <div className="app-shell">
    <aside className={`sidebar${mobileNavOpen ? ' mobile-open' : ''}`}>
      <a className="logo" href="/dashboard" onClick={event => { event.preventDefault(); setActiveModule('overview'); setMobileNavOpen(false); }}>
        <span className="brand-mark"><Image src="/brand-logo.png" alt="" width={38} height={38} priority/></span><span>Neraca<small>FINANCE WORKSPACE</small></span>
      </a>
      <div className="workspace-select">
        <span className="workspace-avatar">{(email[0] || 'P').toUpperCase()}</span>
        <span><b>Workspace Finance</b><small>Perusahaan aktif</small></span><ChevronDown size={15}/>
      </div>
      <nav aria-label="Modul keuangan">
        {navigationGroups.filter(group => group.items.length > 0).map(group => <div className="nav-group" key={group.title}>
          {group.title !== 'OPERASIONAL' && group.title !== 'PAJAK & GOVERNANCE' && <div className="nav-label">{group.title}</div>}
          {group.title === 'OPERASIONAL' || group.title === 'PAJAK & GOVERNANCE' ? <>
            <button type="button" className={`nav-link operations-toggle${isOperationsModule(activeModule) || isGovernanceModule(activeModule) ? ' selected' : ''}`} aria-expanded={group.title === 'OPERASIONAL' ? isOperationsOpen : isGovernanceOpen} onClick={() => group.title === 'OPERASIONAL' ? setIsOperationsOpen(open => !open) : setIsGovernanceOpen(open => !open)}>
              <span className="nav-icon">{group.title === 'OPERASIONAL' ? <CircleDollarSign size={17}/> : <ShieldCheck size={17}/>}</span>{group.title}
              <ChevronDown size={14} className={`operations-chevron${(group.title === 'OPERASIONAL' ? isOperationsOpen : isGovernanceOpen) ? ' open' : ''}`}/>
            </button>
            {(group.title === 'OPERASIONAL' ? isOperationsOpen : isGovernanceOpen) && group.items.map(item => <button
              type="button"
              className={`nav-link nav-sub-link${activeModule === item.id ? ' selected' : ''}`}
              key={item.id}
              onClick={() => { setActiveModule(item.id); setMobileNavOpen(false); }}
            >
              <span className="nav-icon">{item.icon}</span>{item.label}
            </button>)}
          </> : group.items.map(item => <button
            type="button"
            className={`nav-link${activeModule === item.id ? ' selected' : ''}`}
            key={item.id}
            onClick={() => { setActiveModule(item.id); setMobileNavOpen(false); }}
          >
            <span className="nav-icon">{item.icon}</span>{item.label}
            {item.id === 'journals' && <span className="nav-count">{journals.length}</span>}
          </button>)}
        </div>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="user-card"><div className="user-avatar">{(email[0] || 'U').toUpperCase()}</div><span><b>{email || 'Pengguna'}</b><small>{isSuperAdmin ? 'Super Admin' : organizationRole === 'admin' ? 'Admin' : organizationRole === 'finance' ? 'Finance' : 'Viewer'}</small></span><button title="Keluar" onClick={logout}><LogOut size={16}/></button></div>
      </div>
    </aside>
    <main className="main-area">
      <header className="topbar">
        <button className="icon-btn mobile-menu" aria-label="Buka navigasi" onClick={() => setMobileNavOpen(open => !open)}><Menu size={19}/></button>
        <div className="breadcrumb">Workspace <span>/</span> <b>{activeModule === 'overview' ? 'Ringkasan' : navigationGroups.flatMap(group => group.items).find(item => item.id === activeModule)?.label}</b></div>
        <div className="top-actions"><div className="period-chip"><span className={`status-dot${dataReady?'':' idle'}`}/>{loading?'Menghubungkan…':dataReady?'Data Supabase':'Data belum tersedia'}</div><button className="avatar-small" title={email}>{(email[0] || 'U').toUpperCase()}</button></div>
      </header>
      {activeModule === 'overview' ? <div className="content"><div className="page-heading"><div><p className="eyebrow">{new Date().toLocaleDateString('id-ID',{weekday:'long',day:'2-digit',month:'long',year:'numeric'}).toUpperCase()}</p><h1>Ringkasan keuangan</h1><p className="muted">Pantau posisi keuangan dan aktivitas terbaru perusahaan.</p></div><button className="primary-btn compact" onClick={()=>void openJournalForm()}><Plus size={17}/>Buat draft jurnal</button></div>
      {superAdminStatusError && <div className="notice form-notice" role="alert">Gagal memverifikasi menu super admin: {superAdminStatusError}</div>}
      {setupMessage && <div className="setup-banner"><ShieldCheck size={19}/><span><b>{isConfigured ? 'Data Supabase belum tersedia' : 'Langkah setup diperlukan'}</b><small>{setupMessage}</small></span><button className="text-btn" onClick={()=>void load()} disabled={loading}>{loading?'Memuat…':'Coba lagi'}</button></div>}
      <div className="metric-grid"><Metric icon={<Wallet size={18}/>} label="Total debit tercatat" value={dataReady?money(balances.debit):'—'} foot={dataReady?'Akumulasi jurnal terposting':'Menunggu koneksi Supabase'} tone="blue"/><Metric icon={<ArrowDownLeft size={18}/>} label="Pendapatan" value={dataReady?money(balances.revenue):'—'} foot="Akumulasi jurnal terposting" tone="green"/><Metric icon={<ArrowUpRight size={18}/>} label="Beban operasional" value={dataReady?money(balances.expense):'—'} foot="Akumulasi HPP dan beban" tone="orange"/><Metric icon={<Activity size={18}/>} label="Jurnal seimbang" value={dataReady?money(balances.debit-balances.credit):'—'} foot="Selisih debit − kredit" tone="violet"/></div>
      <section className="reports-section" id="reports"><div className="reports-heading"><div><p className="eyebrow">ANALISIS KEUANGAN</p><h2>Laporan keuangan</h2><p className="muted">Ringkasan pendapatan dan beban dari jurnal terposting.</p></div><span className="report-period">6 bulan terakhir</span></div><div className="report-grid"><section className="panel report-panel"><div className="panel-head"><div><h2>Pendapatan &amp; beban</h2><p>Perbandingan per bulan</p></div></div><div className="chart-legend"><span><i className="legend-revenue"/>Pendapatan</span><span><i className="legend-expense"/>Beban</span></div><div className="bar-chart" role="img" aria-label="Grafik perbandingan pendapatan dan beban enam bulan terakhir">{report.months.map(month=><div className="bar-month" key={month.key}><div className="bar-pair"><div className="bar-column"><span className="bar-tooltip">{money(month.revenue)}</span><i className="bar revenue-bar" style={{height:`${month.revenue > 0 ? Math.max(month.revenue / reportMax * 100, 3) : 0}%`}}/></div><div className="bar-column"><span className="bar-tooltip">{money(month.expense)}</span><i className="bar expense-bar" style={{height:`${month.expense > 0 ? Math.max(month.expense / reportMax * 100, 3) : 0}%`}}/></div></div><span className="bar-month-label">{month.label}</span></div>)}</div></section><section className="panel report-panel"><div className="panel-head"><div><h2>Komposisi beban</h2><p>Seluruh periode tercatat</p></div></div>{totalReportedExpenses ? <div className="expense-chart"><div className="expense-donut" role="img" aria-label={`HPP ${Math.round(cogsShare)} persen, beban operasional ${Math.round(100-cogsShare)} persen`} style={{background:`conic-gradient(#16834b 0 ${cogsShare}%, #efbd32 ${cogsShare}% 100%)`}}><span>{money(totalReportedExpenses)}</span></div><div className="expense-legend"><div><i className="legend-cogs"/><span>Harga pokok penjualan<small>{money(report.cogs)}</small></span></div><div><i className="legend-operating"/><span>Beban operasional<small>{money(report.operatingExpense)}</small></span></div></div></div> : <div className="report-empty">Belum ada data beban untuk ditampilkan.</div>}</section></div></section>
      <section className="panel journal-panel" id="journals"><div className="panel-head"><div><h2>Aktivitas jurnal</h2><p>Catatan jurnal terbaru di buku besar.</p></div><div className="panel-actions"><label className="searchbox"><Search size={15}/><input placeholder="Cari jurnal..." value={query} onChange={e=>setQuery(e.target.value)}/></label><button className="secondary-btn" onClick={()=>downloadCsv(filtered)}><FileDown size={15}/>Ekspor</button></div></div><div className="table-wrap"><table><thead><tr><th>NOMOR JURNAL</th><th>TANGGAL</th><th>DESKRIPSI</th><th>STATUS</th><th></th></tr></thead><tbody>{loading ? <tr><td colSpan={5} className="empty">Memuat data…</td></tr> : filtered.length ? filtered.map(j=><tr key={j.id}><td className="journal-id">{j.journal_no}</td><td>{new Date(j.entry_date+'T00:00:00').toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'})}</td><td>{j.memo || 'Jurnal umum'}</td><td><span className={`badge${j.status==='reversed'?' reversed':''}`}><i/>{j.status==='reversed'?'Dibalik':'Terposting'}</span></td><td><button className="row-menu">•••</button></td></tr>) : <tr><td colSpan={5} className="empty"><div className="empty-icon"><BookOpen size={21}/></div><b>Belum ada jurnal</b><span>Jurnal yang kamu buat akan muncul di sini.</span></td></tr>}</tbody></table></div><div className="table-foot">Menampilkan {filtered.length} jurnal terbaru <span>{dataReady?<>Saldo debit {money(balances.debit)} <b>·</b> kredit {money(balances.credit)}</>:'Saldo belum tersedia'}</span></div></section>
      <div className="lower-grid"><section className="panel accounts-panel" id="accounts"><div className="panel-head"><div><h2>Bagan akun</h2><p>Akun aktif untuk pencatatan transaksi Supabase.</p></div><button className="text-btn">Lihat semua <ArrowRightIcon/></button></div>{accounts.length ? <div className="account-list">{accounts.slice(0,5).map(a=><div className="account-row" key={a.id}><span className="account-code">{a.code}</span><span className="account-name">{a.name}<small>{labelCategory(a.category)}</small></span><span className="account-side">{a.normal_side === 'debit' ? 'Debit' : 'Kredit'}</span></div>)}</div> : <div className="small-empty">{dataReady?'Belum ada akun aktif di database.':'Data akun belum dimuat.'}</div>}</section><section className="panel health-panel"><div className="panel-head"><div><h2>Kontrol pembukuan</h2><p>Pemeriksaan dasar integritas jurnal.</p></div><span className="health-icon"><ShieldCheck size={18}/></span></div><div className="health-row"><span><i className="green-dot"/>Keseimbangan jurnal</span><b>{dataReady?(Math.round((balances.debit-balances.credit)*100)===0?'Seimbang':'Perlu diperiksa'):'Belum dimuat'}</b></div><div className="health-row"><span><i className="green-dot"/>Akun aktif</span><b>{dataReady?`${accounts.length} akun`:'Belum dimuat'}</b></div><div className="health-row"><span><i className="green-dot"/>Status periode</span><b>Belum tersedia</b></div><p className="health-note">Jurnal yang sudah terposting tidak dapat diedit. Koreksi dilakukan melalui jurnal pembalik.</p></section></div>
      <footer className="footer">Neraca Finance Workspace <span>•</span> MVP 0.1 <span className="footer-right">Data diperbarui saat halaman dibuka</span></footer></div>
        : activeModule === 'approval-master'
          ? <ApprovalMaster/>
        : activeModule === 'organization-master'
          ? <OrganizationMaster/>
        : activeModule === 'super-admin'
          ? <SuperAdminUsers/>
        : isWorkflowModule(activeModule)
          ? <FinanceWorkflows moduleId={activeModule}/>
          : isOperationsModule(activeModule)
            ? <OperationsWorkspace moduleId={activeModule}/>
          : isGovernanceModule(activeModule)
            ? <GovernanceWorkspace moduleId={activeModule}/>
          : <div className="content"><ModuleWorkspace moduleId={activeModule}/></div>}
    </main>
      {showJournal && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowJournal(false); }}>
        <form className="journal-modal" onSubmit={createJournal}>
          <div className="modal-head">
            <div><p className="eyebrow">BUKU BESAR · APPROVAL</p><h2>Draft jurnal umum</h2></div>
            <button type="button" className="icon-btn" onClick={() => setShowJournal(false)}><X size={20}/></button>
          </div>
          <div className="modal-fields workflow-modal-fields">
            <label>Tanggal transaksi<input type="date" value={date} onChange={event => setDate(event.target.value)} required/></label>
            <label>Deskripsi jurnal<input value={memo} onChange={event => setMemo(event.target.value)} placeholder="Contoh: Pembayaran sewa kantor" required maxLength={200}/></label>
            <label>Checker<select value={checkerId} disabled={loadingJournalReferences || saving} onChange={event => {
              setCheckerId(event.target.value);
              if (approverId === event.target.value) setApproverId('');
            }} required>
              <option value="">{loadingJournalReferences ? 'Memuat checker…' : checkerCandidates.length ? 'Pilih checker aktif' : 'Tidak ada checker aktif selain maker'}</option>
              {checkerCandidates.map(member => <option key={member.user_id} value={member.user_id}>{member.email} · {member.role}</option>)}
            </select></label>
            <label>Approver<select value={approverId} disabled={loadingJournalReferences || saving} onChange={event => setApproverId(event.target.value)} required>
              <option value="">{loadingJournalReferences ? 'Memuat approver…' : approverCandidates.length ? 'Pilih approver aktif' : 'Tidak ada approver aktif selain maker/checker'}</option>
              {approverCandidates.map(member => <option key={member.user_id} value={member.user_id}>{member.email} · {member.role}</option>)}
            </select></label>
          </div>
          {!loadingJournalReferences && !formMessage && !hasDistinctApprovalPair && <div className="notice form-notice" role="status">
            <span>{approvalSetupMessage} Draft memerlukan maker, checker, dan approver yang merupakan tiga anggota berbeda. Undang anggota Finance di Master Pengguna, lalu aktifkan hak Checker dan Approver pada dua anggota berbeda.</span>
            {(isOrganizationAdmin || isSuperAdmin) && <button type="button" className="text-btn" onClick={() => {
              setShowJournal(false);
              setActiveModule('approval-master');
            }}>Kelola pengguna &amp; hak akses</button>}
            {!isOrganizationAdmin && !isSuperAdmin && <span>Minta Admin organisasi mengundang anggota dan mengatur hak approval.</span>}
          </div>}
          <div className="lines-heading"><b>Rincian jurnal</b><span>Debit harus sama dengan kredit</span></div>
          <div className="line-table">
            <div className="line-labels"><span>AKUN</span><span>KETERANGAN</span><span>DEBIT</span><span>KREDIT</span><span></span></div>
            {lines.map((line, index) => <div className="line-wrapper" key={index}>
              <div className="line-inputs">
                <select value={line.account_id} onChange={event => changeLine(setLines, index, 'account_id', event.target.value)} required>
                  <option value="">Pilih akun</option>
                  {accounts.map(account => <option key={account.id} value={account.id}>{account.code} — {account.name}</option>)}
                </select>
                <input placeholder="Keterangan" value={line.description} onChange={event => changeLine(setLines, index, 'description', event.target.value)}/>
                <input type="number" min="0" step="0.01" placeholder="0" value={line.debit} onChange={event => changeLine(setLines, index, 'debit', event.target.value)}/>
                <input type="number" min="0" step="0.01" placeholder="0" value={line.credit} onChange={event => changeLine(setLines, index, 'credit', event.target.value)}/>
                <button type="button" className="remove-line" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, lineIndex) => lineIndex !== index))}><X size={15}/></button>
              </div>
              {requiredDimensionRules.filter(rule => rule.account_id === line.account_id).map(rule => <label className="journal-dimension-select" key={rule.dimension_id}>
                Wajib: {journalDimensions.find(dimension => dimension.id === rule.dimension_id)?.name || 'Dimensi'}
                <select required value={line.dimensions[rule.dimension_id] || ''} onChange={event => setLines(old => old.map((current, lineIndex) => lineIndex === index
                  ? { ...current, dimensions: { ...current.dimensions, [rule.dimension_id]: event.target.value } }
                  : current))}>
                  <option value="">Pilih nilai dimensi</option>
                  {journalDimensionValues.filter(value => value.dimension_id === rule.dimension_id).map(value => <option key={value.id} value={value.id}>{value.code} · {value.name}</option>)}
                </select>
              </label>)}
            </div>)}
          </div>
          <button type="button" className="add-line" onClick={() => setLines([...lines, blankLine()])}><Plus size={15}/>Tambah baris</button>
          <div className="totals-row"><span>Total</span><b>{money(totals.debit)}</b><b>{money(totals.credit)}</b></div>
          {formMessage && <div className="notice form-notice" role="alert">
            {formMessage}
            {(isOrganizationAdmin || isSuperAdmin) && <button type="button" className="text-btn" onClick={() => {
              setShowJournal(false);
              setActiveModule('approval-master');
            }}>Buka Master Pengguna &amp; Hak Akses</button>}
          </div>}
          <div className="workflow-success journal-approval-note">Draft tidak langsung diposting: checker melakukan review terlebih dahulu, lalu approver menyetujui dan mem-post jurnal.</div>
          <div className="modal-foot">
            <span className={Math.round((totals.debit - totals.credit) * 100) === 0 && totals.debit > 0 ? 'balanced' : 'unbalanced'}>
              <span/>{Math.round((totals.debit - totals.credit) * 100) === 0 && totals.debit > 0 ? 'Seimbang' : 'Belum seimbang'}
            </span>
            <button type="button" className="secondary-btn" onClick={() => setShowJournal(false)}>Batal</button>
            <button className="primary-btn compact" disabled={saving || !accounts.length}>{loadingJournalReferences ? 'Memuat referensi…' : saving ? 'Menyimpan…' : 'Kirim ke checker'}</button>
          </div>
        </form>
      </div>}
    </div>;
}

function Metric({icon,label,value,foot,tone}:{icon:React.ReactNode;label:string;value:string;foot:string;tone:string}){return <div className="metric-card"><div className="metric-top"><span className={`metric-icon ${tone}`}>{icon}</span><span className="metric-period">DATA SUPABASE</span></div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-foot">{foot}</div></div>}
function isWorkflowModule(moduleId: 'overview' | ModuleId): moduleId is WorkflowModule { return ['dimensions','recurring','accrual','approval'].includes(moduleId); }
function isOperationsModule(moduleId: 'overview' | ModuleId): moduleId is OperationsModule { return ['ap','ar','cash','inventory','assets'].includes(moduleId); }
function isGovernanceModule(moduleId: 'overview' | ModuleId): moduleId is GovernanceModule { return ['tax','period','audit','settings','help'].includes(moduleId); }
function ArrowRightIcon(){return <span aria-hidden>↗</span>}
function labelCategory(c:string){return ({asset:'Aset',liability:'Liabilitas',equity:'Ekuitas',revenue:'Pendapatan',expense:'Beban',cogs:'Harga Pokok Penjualan'} as Record<string,string>)[c]||c}
function changeLine(setter:React.Dispatch<React.SetStateAction<LineDraft[]>>,i:number,key:keyof LineDraft,value:string){setter(old=>old.map((l,idx)=>idx===i?{...l,[key]:value,...(key==='debit'&&Number(value)>0?{credit:''}:{}),...(key==='credit'&&Number(value)>0?{debit:''}:{})}:l))}
function downloadCsv(items:Journal[]){const csv=['Nomor Jurnal,Tanggal,Deskripsi,Status',...items.map(j=>[j.journal_no,j.entry_date,`"${(j.memo||'').replaceAll('"','""')}"`,j.status].join(','))].join('\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='jurnal-umum.csv';a.click();URL.revokeObjectURL(a.href)}
