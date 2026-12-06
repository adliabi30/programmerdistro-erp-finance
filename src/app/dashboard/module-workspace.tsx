'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type ModuleId =
  | 'journals'
  | 'coa'
  | 'dimensions'
  | 'recurring'
  | 'accrual'
  | 'approval'
  | 'approval-master'
  | 'organization-master'
  | 'super-admin'
  | 'ap'
  | 'ar'
  | 'cash'
  | 'inventory'
  | 'assets'
  | 'tax'
  | 'period'
  | 'audit'
  | 'settings'
  | 'help';

type ModuleConfig = {
  title: string;
  description: string;
  table: string;
  columns: { key: string; label: string }[];
  orderBy: string;
  empty: string;
};

const configs: Record<ModuleId, ModuleConfig> = {
  journals: {
    title: 'Jurnal',
    description: 'Entri jurnal yang tersimpan di Supabase.',
    table: 'journal_entries',
    columns: [
      { key: 'journal_no', label: 'Nomor jurnal' },
      { key: 'entry_date', label: 'Tanggal' },
      { key: 'memo', label: 'Deskripsi' },
      { key: 'status', label: 'Status' },
      { key: 'created_at', label: 'Dibuat' },
    ],
    orderBy: 'entry_date',
    empty: 'Belum ada jurnal di organisasi ini.',
  },
  coa: {
    title: 'CoA multi-level',
    description: 'Bagan akun dan relasi induk akun dari database.',
    table: 'accounts',
    columns: [
      { key: 'code', label: 'Kode akun' },
      { key: 'name', label: 'Nama akun' },
      { key: 'category', label: 'Kategori' },
      { key: 'parent_account_id', label: 'Akun induk' },
      { key: 'is_posting', label: 'Posting' },
      { key: 'is_active', label: 'Status' },
    ],
    orderBy: 'code',
    empty: 'Belum ada akun pada organisasi ini.',
  },
  dimensions: {
    title: 'Mandatory dimensions',
    description: 'Dimensi yang telah dikonfigurasi untuk organisasi.',
    table: 'dimensions',
    columns: [
      { key: 'code', label: 'Kode' },
      { key: 'name', label: 'Nama dimensi' },
      { key: 'dimension_type', label: 'Jenis' },
      { key: 'is_active', label: 'Status' },
    ],
    orderBy: 'code',
    empty: 'Belum ada dimensi. Aturan dimensi wajib belum dapat dikonfigurasi dari UI.',
  },
  recurring: {
    title: 'Recurring journal',
    description: 'Jadwal jurnal berulang yang sudah tersimpan.',
    table: 'recurring_journals',
    columns: [
      { key: 'code', label: 'Kode' },
      { key: 'name', label: 'Nama jadwal' },
      { key: 'frequency', label: 'Frekuensi' },
      { key: 'next_run_on', label: 'Jadwal berikutnya' },
      { key: 'status', label: 'Status' },
    ],
    orderBy: 'next_run_on',
    empty: 'Belum ada jadwal jurnal berulang.',
  },
  accrual: {
    title: 'Accrual & auto-reversal',
    description: 'Akrual tersimpan beserta tanggal pembalik yang direncanakan.',
    table: 'accruals',
    columns: [
      { key: 'reference_no', label: 'Referensi' },
      { key: 'description', label: 'Deskripsi' },
      { key: 'accrual_date', label: 'Tanggal akrual' },
      { key: 'reversal_date', label: 'Tanggal pembalik' },
      { key: 'amount', label: 'Nilai' },
      { key: 'status', label: 'Status' },
    ],
    orderBy: 'accrual_date',
    empty: 'Belum ada akrual. Penjadwalan dan posting jurnal pembalik belum tersedia di UI.',
  },
  approval: {
    title: 'Maker · Checker · Approver',
    description: 'Draft jurnal dan status alur persetujuan.',
    table: 'journal_drafts',
    columns: [
      { key: 'draft_no', label: 'Nomor draft' },
      { key: 'entry_date', label: 'Tanggal' },
      { key: 'memo', label: 'Deskripsi' },
      { key: 'status', label: 'Tahap' },
      { key: 'created_at', label: 'Diajukan' },
    ],
    orderBy: 'created_at',
    empty: 'Belum ada draft jurnal. Aksi checker dan approver belum tersedia di UI.',
  },
  'approval-master': {
    title: 'Master Pengguna & Hak Akses',
    description: 'Role, status, dan hak kerja pengguna organisasi.',
    table: 'organization_user_access',
    columns: [
      { key: 'user_id', label: 'ID anggota' },
      { key: 'can_check', label: 'Checker' },
      { key: 'can_approve', label: 'Approver' },
      { key: 'updated_at', label: 'Diperbarui' },
    ],
    orderBy: 'updated_at',
    empty: 'Belum ada data akses pengguna.',
  },
  'super-admin': {
    title: 'Super Admin',
    description: 'Administrasi pengguna organisasi.',
    table: 'organizations',
    columns: [
      { key: 'name', label: 'Organisasi' },
      { key: 'id', label: 'ID organisasi' },
    ],
    orderBy: 'name',
    empty: 'Belum ada organisasi.',
  },
  'organization-master': {
    title: 'Master Organisasi',
    description: 'Data dan status organisasi platform.',
    table: 'organizations',
    columns: [
      { key: 'name', label: 'Organisasi' },
      { key: 'status', label: 'Status' },
      { key: 'id', label: 'ID organisasi' },
    ],
    orderBy: 'name',
    empty: 'Belum ada organisasi.',
  },
  ap: {
    title: 'Accounts Payable · AP',
    description: 'Tagihan pemasok yang tersimpan di database.',
    table: 'ap_bills',
    columns: [
      { key: 'bill_no', label: 'Nomor tagihan' },
      { key: 'vendor_id', label: 'ID pemasok' },
      { key: 'bill_date', label: 'Tanggal' },
      { key: 'due_date', label: 'Jatuh tempo' },
      { key: 'total', label: 'Total' },
      { key: 'status', label: 'Status' },
    ],
    orderBy: 'due_date',
    empty: 'Belum ada tagihan pemasok.',
  },
  ar: {
    title: 'Accounts Receivable · AR',
    description: 'Invoice pelanggan yang tersimpan di database.',
    table: 'ar_invoices',
    columns: [
      { key: 'invoice_no', label: 'Nomor invoice' },
      { key: 'customer_id', label: 'ID pelanggan' },
      { key: 'invoice_date', label: 'Tanggal' },
      { key: 'due_date', label: 'Jatuh tempo' },
      { key: 'total', label: 'Total' },
      { key: 'status', label: 'Status' },
    ],
    orderBy: 'due_date',
    empty: 'Belum ada invoice pelanggan.',
  },
  cash: {
    title: 'Cash & Bank',
    description: 'Rekening kas/bank yang dipetakan ke akun buku besar.',
    table: 'cash_bank_accounts',
    columns: [
      { key: 'code', label: 'Kode' },
      { key: 'name', label: 'Nama rekening' },
      { key: 'account_type', label: 'Jenis' },
      { key: 'currency_code', label: 'Mata uang' },
      { key: 'account_id', label: 'ID akun buku besar' },
      { key: 'is_active', label: 'Status' },
    ],
    orderBy: 'code',
    empty: 'Belum ada rekening kas atau bank.',
  },
  inventory: {
    title: 'Inventory',
    description: 'Barang persediaan yang telah terdaftar.',
    table: 'inventory_items',
    columns: [
      { key: 'sku', label: 'SKU' },
      { key: 'name', label: 'Nama barang' },
      { key: 'unit_of_measure', label: 'Satuan' },
      { key: 'costing_method', label: 'Metode biaya' },
      { key: 'is_active', label: 'Status' },
    ],
    orderBy: 'sku',
    empty: 'Belum ada barang persediaan.',
  },
  assets: {
    title: 'Fixed assets',
    description: 'Register aset tetap dan parameter penyusutan.',
    table: 'fixed_assets',
    columns: [
      { key: 'asset_code', label: 'Kode aset' },
      { key: 'name', label: 'Nama aset' },
      { key: 'acquired_on', label: 'Tanggal perolehan' },
      { key: 'cost', label: 'Nilai perolehan' },
      { key: 'useful_life_months', label: 'Umur manfaat (bulan)' },
      { key: 'status', label: 'Status' },
    ],
    orderBy: 'asset_code',
    empty: 'Belum ada aset tetap terdaftar.',
  },
  tax: {
    title: 'Tax engine',
    description: 'Kode pajak dan tarif yang dikonfigurasi.',
    table: 'tax_codes',
    columns: [
      { key: 'code', label: 'Kode pajak' },
      { key: 'name', label: 'Nama' },
      { key: 'tax_type', label: 'Jenis' },
      { key: 'rate', label: 'Tarif (%)' },
      { key: 'tax_account_id', label: 'ID akun pajak' },
      { key: 'is_active', label: 'Status' },
    ],
    orderBy: 'code',
    empty: 'Belum ada kode pajak. Perhitungan dan pelaporan pajak belum tersedia di UI.',
  },
  period: {
    title: 'Period lock',
    description: 'Status periode pembukuan dan informasi penguncian.',
    table: 'accounting_periods',
    columns: [
      { key: 'period_year', label: 'Tahun' },
      { key: 'period_month', label: 'Bulan' },
      { key: 'status', label: 'Status' },
      { key: 'locked_at', label: 'Waktu lock' },
      { key: 'lock_reason', label: 'Alasan' },
    ],
    orderBy: 'period_year',
    empty: 'Belum ada catatan periode. Periode yang tidak tercatat tetap terbuka sesuai aturan posting saat ini.',
  },
  audit: {
    title: 'Audit log',
    description: 'Jejak perubahan pada modul keuangan yang dicatat database.',
    table: 'audit_logs',
    columns: [
      { key: 'created_at', label: 'Waktu' },
      { key: 'actor_id', label: 'ID pengguna' },
      { key: 'action', label: 'Aksi' },
      { key: 'table_name', label: 'Tabel' },
      { key: 'record_id', label: 'ID catatan' },
    ],
    orderBy: 'created_at',
    empty: 'Belum ada aktivitas yang tercatat di audit log.',
  },
  settings: {
    title: 'Pengaturan',
    description: 'Preferensi keuangan dan identitas pajak organisasi.',
    table: 'organization_finance_settings',
    columns: [
      { key: 'legal_name', label: 'Nama legal' },
      { key: 'tax_registration_number', label: 'Nomor pajak' },
      { key: 'tax_country_code', label: 'Negara' },
      { key: 'base_currency', label: 'Mata uang' },
      { key: 'timezone', label: 'Zona waktu' },
      { key: 'fiscal_year_start_month', label: 'Awal tahun fiskal' },
    ],
    orderBy: 'updated_at',
    empty: 'Preferensi keuangan belum diatur.',
  },
  help: {
    title: 'Pusat bantuan',
    description: 'Artikel panduan dan permintaan bantuan organisasi.',
    table: 'finance_help_articles',
    columns: [
      { key: 'category', label: 'Kategori' },
      { key: 'title', label: 'Judul' },
      { key: 'content', label: 'Panduan' },
    ],
    orderBy: 'category',
    empty: 'Belum ada artikel bantuan.',
  },
};

function displayValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Aktif' : 'Nonaktif';
  if (typeof value === 'number' && ['amount', 'total', 'cost'].includes(key)) {
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value);
  }
  if (typeof value === 'string' && key.endsWith('_at')) return new Date(value).toLocaleString('id-ID');
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00:00`).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  if (typeof value === 'string' && value.length > 22 && /^[0-9a-f-]{36}$/i.test(value)) return `${value.slice(0, 8)}…`;
  return String(value);
}

export default function ModuleWorkspace({ moduleId }: { moduleId: ModuleId }) {
  const config = configs[moduleId];
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;
    async function loadModule() {
      setLoading(true);
      setErrorMessage('');
      if (!supabase) {
        setErrorMessage('Supabase belum dikonfigurasi.');
        setLoading(false);
        return;
      }

      const selectedColumns = config.columns.map(column => column.key).join(',');
      const { data, error } = await supabase
        .from(config.table)
        .select(selectedColumns)
        .order(config.orderBy, { ascending: false })
        .limit(50);

      if (!active) return;
      if (error) {
        setRows([]);
        setErrorMessage(`Gagal memuat data ${config.title} dari Supabase: ${error.message}`);
      } else {
        setRows((data || []) as unknown as Record<string, unknown>[]);
      }
      setLoading(false);
    }

    void loadModule();
    return () => { active = false; };
  }, [config]);

  return <section className="module-workspace">
    <div className="page-heading">
      <div>
        <p className="eyebrow">MODUL KEUANGAN · DATA SUPABASE</p>
        <h1>{config.title}</h1>
        <p className="muted">{config.description}</p>
      </div>
      <span className="module-record-count">{loading ? 'Memuat…' : `${rows.length} baris dimuat`}</span>
    </div>
    <div className="setup-banner module-readonly-note">
      <span className="module-note-icon">i</span>
      <span><b>Data asli, tampilan baca saja</b><small>Data ditampilkan dari database organisasi Anda. Form transaksi dan aksi posting modul ini belum tersedia.</small></span>
    </div>
    {errorMessage ? <div className="notice module-error" role="alert">{errorMessage}</div> : null}
    <section className="panel module-data-panel">
      <div className="panel-head">
        <div><h2>{config.title}</h2><p>{loading ? 'Memuat dari Supabase…' : `Menampilkan ${rows.length} dari maksimal 50 catatan terbaru.`}</p></div>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr>{config.columns.map(column => <th key={column.key}>{column.label.toUpperCase()}</th>)}</tr></thead>
          <tbody>
            {loading ? <tr><td className="module-empty" colSpan={config.columns.length}>Memuat data dari Supabase…</td></tr>
              : errorMessage ? <tr><td className="module-empty" colSpan={config.columns.length}>Data tidak ditampilkan karena query gagal.</td></tr>
                : rows.length ? rows.map((row, index) => <tr key={String(row.id || row.record_id || index)}>
                  {config.columns.map(column => <td key={column.key}>{displayValue(column.key, row[column.key])}</td>)}
                </tr>)
                  : <tr><td className="module-empty" colSpan={config.columns.length}>{config.empty}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  </section>;
}
