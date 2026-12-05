'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type OperationsModule = 'ap' | 'ar' | 'cash' | 'inventory' | 'assets';
type Row = Record<string, unknown>;
type Account = { id: string; code: string; name: string; category: string };
type Partner = { id: string; code: string; name: string; payment_terms_days: number };
type CashAccount = { id: string; code: string; name: string; account_id: string; currency_code: string; account_type: string };
type Item = { id: string; sku: string; name: string; unit_of_measure: string; costing_method: string; inventory_account_id: string; cogs_account_id: string };
type Location = { id: string; code: string; name: string };
type Member = { user_id: string; email: string; role: string; can_check: boolean; can_approve: boolean };
type DimensionRule = { account_id: string; dimension_id: string };
type DimensionValue = { id: string; dimension_id: string; code: string; name: string };
type TaxCode = { id: string; code: string; name: string; rate: number; tax_type: string; tax_account_id: string };

const today = () => new Date().toISOString().slice(0, 10);
const emptyData: Record<string, Row[]> = {
  partners: [], documents: [], payments: [], cashAccounts: [], transfers: [],
  items: [], locations: [], balances: [], movements: [], assets: [], depreciation: [],
};
const labels: Record<OperationsModule, { title: string; description: string }> = {
  ap: { title: 'Hutang usaha · AP', description: 'Kelola vendor, tagihan, pembayaran, dan saldo hutang.' },
  ar: { title: 'Piutang usaha · AR', description: 'Kelola pelanggan, invoice, penerimaan kas, dan saldo piutang.' },
  cash: { title: 'Cash & Bank', description: 'Daftarkan rekening, catat transfer antar rekening, dan telusuri jurnal kas/bank.' },
  inventory: { title: 'Inventory', description: 'Kelola barang/lokasi, penerimaan, pengeluaran, saldo, dan valuasi stok.' },
  assets: { title: 'Fixed assets', description: 'Daftarkan perolehan aset dan ajukan penyusutan periodik untuk approval.' },
};

export default function OperationsWorkspace({ moduleId }: { moduleId: OperationsModule }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [cashAccounts, setCashAccounts] = useState<CashAccount[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [rules, setRules] = useState<DimensionRule[]>([]);
  const [dimensionValues, setDimensionValues] = useState<DimensionValue[]>([]);
  const [taxOptions, setTaxOptions] = useState<TaxCode[]>([]);
  const [makerId, setMakerId] = useState('');
  const [data, setData] = useState<Record<string, Row[]>>(emptyData);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [dimensionSelection, setDimensionSelection] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    code: '', name: '', taxNumber: '', terms: '30',
    documentNo: '', documentDate: today(), dueDate: today(),
    partnerId: '', targetDocumentId: '', accountId: '', controlAccountId: '', taxCodeId: '',
    quantity: '1', unitPrice: '', description: '',
    paymentNo: '', paymentDate: today(), amount: '', cashAccountId: '',
    cashCode: '', cashName: '', cashType: 'bank', currency: 'IDR',
    transferNo: '', transferDate: today(), sourceCashId: '', destinationCashId: '', memo: '',
    sku: '', uom: 'unit', costing: 'weighted_average', inventoryAccountId: '', cogsAccountId: '',
    locationCode: '', locationName: '', itemId: '', locationId: '', movementType: 'receipt',
    movementDate: today(), movementQuantity: '', unitCost: '', offsetAccountId: '', reference: '',
    assetCode: '', assetName: '', acquiredOn: today(), assetCost: '', residualValue: '0',
    usefulLife: '60', depreciationMethod: 'straight_line', assetAccountId: '',
    accumulatedAccountId: '', depreciationExpenseAccountId: '',
    periodYear: String(new Date().getFullYear()), periodMonth: String(new Date().getMonth() + 1),
    checkerId: '', approverId: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    if (!supabase) {
      setErrorMessage('Supabase belum dikonfigurasi.');
      setLoading(false);
      return;
    }
    const [userResult, accountResult, memberResult, ruleResult, valueResult] = await Promise.all([
      supabase.auth.getUser(),
      supabase.from('accounts').select('id,code,name,category').eq('is_active', true).eq('is_posting', true).order('code'),
      supabase.rpc('get_finance_approval_members'),
      supabase.from('account_dimension_rules').select('account_id,dimension_id').eq('is_required', true),
      supabase.from('dimension_values').select('id,dimension_id,code,name').eq('is_active', true).order('code'),
    ]);
    const next = { ...emptyData };
    const extraResults: { name: string; error: { message: string } | null }[] = [];
    if (moduleId === 'ap' || moduleId === 'ar') {
      const partnerTable = moduleId === 'ap' ? 'vendors' : 'customers';
      const documentTable = moduleId === 'ap' ? 'ap_bills' : 'ar_invoices';
      const paymentTable = moduleId === 'ap' ? 'ap_payments' : 'ar_receipts';
      const [partnerResult, documentResult, paymentResult, cashResult, taxResult] = await Promise.all([
        supabase.from(partnerTable).select('id,code,name,payment_terms_days').eq('is_active', true).order('name'),
        moduleId === 'ap'
          ? supabase.from(documentTable).select('id,bill_no,bill_date,due_date,total,status,vendor_id,control_account_id').order('bill_date', { ascending: false }).limit(50)
          : supabase.from(documentTable).select('id,invoice_no,invoice_date,due_date,total,status,customer_id,control_account_id').order('invoice_date', { ascending: false }).limit(50),
        moduleId === 'ap'
          ? supabase.from(paymentTable).select('id,payment_no,payment_date,amount,status,cash_bank_account_id').order('payment_date', { ascending: false }).limit(30)
          : supabase.from(paymentTable).select('id,receipt_no,receipt_date,amount,status,cash_bank_account_id').order('receipt_date', { ascending: false }).limit(30),
        supabase.from('cash_bank_accounts').select('id,code,name,account_type,account_id,currency_code').eq('is_active', true).order('code'),
        supabase.from('tax_codes').select('id,code,name,rate,tax_type,tax_account_id').eq('is_active', true).eq('tax_type', moduleId === 'ap' ? 'purchase' : 'sales').order('code'),
      ]);
      next.partners = (partnerResult.data || []) as Row[];
      next.documents = (documentResult.data || []) as Row[];
      next.payments = (paymentResult.data || []) as Row[];
      extraResults.push(
        { name: partnerTable, error: partnerResult.error },
        { name: documentTable, error: documentResult.error },
        { name: paymentTable, error: paymentResult.error },
        { name: 'cash_bank_accounts', error: cashResult.error },
        { name: 'tax_codes', error: taxResult.error },
      );
      setPartners((partnerResult.data || []) as Partner[]);
      setCashAccounts((cashResult.data || []) as CashAccount[]);
      setTaxOptions((taxResult.data || []) as TaxCode[]);
    } else if (moduleId === 'cash') {
      const [cashResult, transferResult, journalResult] = await Promise.all([
        supabase.from('cash_bank_accounts').select('id,code,name,account_type,account_id,currency_code').eq('is_active', true).order('code'),
        supabase.from('cash_bank_transfers').select('id,transfer_no,transfer_date,source_account_id,destination_account_id,amount,status').order('transfer_date', { ascending: false }).limit(40),
        supabase.from('journal_entries').select('id,journal_no,entry_date,memo,status').order('entry_date', { ascending: false }).limit(30),
      ]);
      next.cashAccounts = (cashResult.data || []) as Row[];
      next.transfers = (transferResult.data || []) as Row[];
      next.documents = (journalResult.data || []) as Row[];
      extraResults.push({ name: 'cash_bank_accounts', error: cashResult.error }, { name: 'cash_bank_transfers', error: transferResult.error }, { name: 'journal_entries', error: journalResult.error });
      setCashAccounts((cashResult.data || []) as CashAccount[]);
    } else if (moduleId === 'inventory') {
      const [itemResult, locationResult, balanceResult, movementResult] = await Promise.all([
        supabase.from('inventory_items').select('id,sku,name,unit_of_measure,costing_method,inventory_account_id,cogs_account_id').eq('is_active', true).order('sku'),
        supabase.from('inventory_locations').select('id,code,name').eq('is_active', true).order('code'),
        supabase.from('inventory_balances').select('item_id,location_id,quantity,inventory_value').order('item_id').limit(200),
        supabase.from('inventory_movements').select('id,item_id,location_id,movement_type,quantity,unit_cost,effective_date,reference,status').order('effective_date', { ascending: false }).limit(50),
      ]);
      next.items = (itemResult.data || []) as Row[];
      next.locations = (locationResult.data || []) as Row[];
      next.balances = (balanceResult.data || []) as Row[];
      next.movements = (movementResult.data || []) as Row[];
      extraResults.push({ name: 'inventory_items', error: itemResult.error }, { name: 'inventory_locations', error: locationResult.error }, { name: 'inventory_balances', error: balanceResult.error }, { name: 'inventory_movements', error: movementResult.error });
      setItems((itemResult.data || []) as Item[]);
      setLocations((locationResult.data || []) as Location[]);
    } else {
      const [assetResult, depreciationResult, cashResult] = await Promise.all([
        supabase.from('fixed_assets').select('id,asset_code,name,acquired_on,cost,residual_value,useful_life_months,depreciation_method,accumulated_depreciation,status').order('asset_code').limit(100),
        supabase.from('asset_depreciation_runs').select('id,period_year,period_month,status,posted_journal_entry_id').order('period_year', { ascending: false }).limit(30),
        supabase.from('cash_bank_accounts').select('id,code,name,account_type,account_id,currency_code').eq('is_active', true).order('code'),
      ]);
      next.assets = (assetResult.data || []) as Row[];
      next.depreciation = (depreciationResult.data || []) as Row[];
      extraResults.push({ name: 'fixed_assets', error: assetResult.error }, { name: 'asset_depreciation_runs', error: depreciationResult.error }, { name: 'cash_bank_accounts', error: cashResult.error });
      setCashAccounts((cashResult.data || []) as CashAccount[]);
    }
    const failures = [
      userResult.error && `session: ${userResult.error.message}`,
      accountResult.error && `accounts: ${accountResult.error.message}`,
      memberResult.error && `approval master: ${memberResult.error.message}`,
      ruleResult.error && `account_dimension_rules: ${ruleResult.error.message}`,
      valueResult.error && `dimension_values: ${valueResult.error.message}`,
      ...extraResults.map(result => result.error && `${result.name}: ${result.error.message}`),
    ].filter((message): message is string => Boolean(message));
    const user = userResult.data.user;
    if (!user) failures.push('Sesi pengguna tidak ditemukan.');
    if (failures.length || !user) setErrorMessage(`Gagal memuat data operasional dari Supabase: ${failures.join(' · ')}`);
    else {
      setMakerId(user.id);
      setAccounts((accountResult.data || []) as Account[]);
      setMembers((memberResult.data || []) as Member[]);
      setRules((ruleResult.data || []) as DimensionRule[]);
      setDimensionValues((valueResult.data || []) as DimensionValue[]);
      setData(next);
    }
    setLoading(false);
  }, [moduleId]);

  useEffect(() => { void load(); }, [load]);
  function setField<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm(current => ({ ...current, [key]: value }));
  }
  function accountDimensions(accountId: string, key: string) {
    return rules.filter(rule => rule.account_id === accountId).map(rule => ({
      dimension_id: rule.dimension_id,
      value_id: dimensionSelection[`${key}:${rule.dimension_id}`] || '',
    }));
  }
  function hasMandatoryDimensions(accountId: string) {
    return rules.some(rule => rule.account_id === accountId);
  }
  function DimensionFields({ accountId, prefix }: { accountId: string; prefix: string }) {
    const requiredRules = rules.filter(rule => rule.account_id === accountId);
    if (!requiredRules.length) return null;
    return <div className="ops-dimensions">{requiredRules.map(rule => <label key={rule.dimension_id}>
      Mandatory dimension<select required value={dimensionSelection[`${prefix}:${rule.dimension_id}`] || ''} onChange={event => setDimensionSelection(current => ({ ...current, [`${prefix}:${rule.dimension_id}`]: event.target.value }))}>
        <option value="">Pilih nilai</option>{dimensionValues.filter(value => value.dimension_id === rule.dimension_id).map(value => <option value={value.id} key={value.id}>{value.code} · {value.name}</option>)}
      </select>
    </label>)}</div>;
  }
  function MemberFields() {
    const checkers = members.filter(member => member.can_check && member.user_id !== makerId && member.user_id !== form.approverId);
    const approvers = members.filter(member => member.can_approve && member.user_id !== makerId);
    return <div className="ops-form-grid">
      <label>Checker<select required value={form.checkerId} onChange={event => setField('checkerId', event.target.value)}><option value="">Pilih checker aktif</option>{checkers.filter(member => member.user_id !== form.approverId).map(member => <option key={member.user_id} value={member.user_id}>{member.email} · {member.role}</option>)}</select></label>
      <label>Approver<select required value={form.approverId} onChange={event => setField('approverId', event.target.value)}><option value="">Pilih approver aktif</option>{approvers.filter(member => member.user_id !== form.checkerId).map(member => <option key={member.user_id} value={member.user_id}>{member.email} · {member.role}</option>)}</select></label>
    </div>;
  }
  async function rpc(name: string, args: Record<string, unknown>, success: string) {
    if (!supabase || busy) return;
    if (!window.confirm(`${success} Data akan disimpan ke Supabase dan jurnal menunggu checker lalu approver.`)) return;
    setBusy(true); setErrorMessage(''); setNotice('');
    const { error } = await supabase.rpc(name, args);
    setBusy(false);
    if (error) { setErrorMessage(error.message); return; }
    setNotice(success);
    await load();
  }
  async function createMaster(kind: string, dataPayload: Record<string, unknown>, message: string) {
    await rpc('create_operations_master', { p_kind: kind, p_data: dataPayload }, message);
  }
  const title = labels[moduleId];
  const approvalPairAvailable = members.some(checker => checker.can_check && checker.user_id !== makerId
    && members.some(approver => approver.can_approve && approver.user_id !== makerId && approver.user_id !== checker.user_id));
  const cashAccountsWithoutDimensions = cashAccounts.filter(account => !hasMandatoryDimensions(account.account_id));
  const itemsWithoutDimensions = items.filter(item => !hasMandatoryDimensions(item.inventory_account_id) && !hasMandatoryDimensions(item.cogs_account_id));
  const isAp = moduleId === 'ap';
  const documentPrefix = isAp ? 'bill' : 'invoice';
  const partnerLabel = isAp ? 'Vendor' : 'Pelanggan';
  const documentNoLabel = isAp ? 'Nomor tagihan' : 'Nomor invoice';

  if (loading) return <div className="content"><div className="panel module-empty">Memuat modul operasional dari Supabase…</div></div>;

  return <div className="content finance-workflow ops-workspace">
    <div className="page-heading"><div><p className="eyebrow">OPERASIONAL · DATA SUPABASE</p><h1>{title.title}</h1><p className="muted">{title.description}</p></div><button type="button" className="secondary-btn" disabled={busy} onClick={() => void load()}>Muat ulang</button></div>
    <div className="setup-banner workflow-simulation-banner"><span><b>Alur transaksi terkontrol</b><small>Data ditulis melalui RPC database, terikat ke organisasi aktif, dan jurnal menunggu checker lalu approver sebelum posting.</small></span></div>
    {!approvalPairAvailable && <div className="notice form-notice">Pasangan checker dan approver yang berbeda belum tersedia. Aktifkan anggota melalui menu “Master checker &amp; approver” sebelum mengirim transaksi.</div>}
    {errorMessage && <div className="notice form-notice" role="alert">{errorMessage}</div>}
    {notice && <div className="workflow-success" role="status">{notice}</div>}

    {moduleId === 'ap' && <>
      <div className="ops-grid">
        <section className="panel workflow-panel"><PanelHead title="Master vendor" subtitle="Vendor menjadi relasi wajib setiap tagihan."/>
          <form className="workflow-form" onSubmit={event => { event.preventDefault(); void createMaster('vendor', { code: form.code, name: form.name, tax_number: form.taxNumber, payment_terms_days: Number(form.terms) }, 'Vendor tersimpan.'); }}>
            <label>Kode vendor<input required value={form.code} onChange={event => setField('code', event.target.value)}/></label><label>Nama vendor<input required value={form.name} onChange={event => setField('name', event.target.value)}/></label>
            <label>NPWP (opsional)<input value={form.taxNumber} onChange={event => setField('taxNumber', event.target.value)}/></label><label>Termin pembayaran (hari)<input type="number" min="0" value={form.terms} onChange={event => setField('terms', event.target.value)}/></label>
            <button className="primary-btn compact" disabled={busy}>Simpan vendor</button>
          </form>
        </section>
        <section className="panel workflow-panel"><PanelHead title="Ajukan tagihan vendor" subtitle="Hitung pajak pembelian dan jurnal hutang secara otomatis."/>
          <form className="workflow-form" onSubmit={event => { event.preventDefault(); void rpc('submit_ap_bill', {
            p_vendor_id: form.partnerId, p_bill_no: form.documentNo, p_bill_date: form.documentDate, p_due_date: form.dueDate,
            p_control_account_id: form.controlAccountId, p_lines: [{ description: form.description, account_id: form.accountId, tax_code_id: form.taxCodeId || null, quantity: Number(form.quantity), unit_price: Number(form.unitPrice), dimensions: accountDimensions(form.accountId, 'ap-line') }],
            p_checker_id: form.checkerId, p_approver_id: form.approverId,
          }, 'Tagihan diajukan dan menunggu approval.'); }}>
            <label>Vendor<select required value={form.partnerId} onChange={event => setField('partnerId', event.target.value)}><option value="">Pilih vendor</option>{partners.map(partner => <option key={partner.id} value={partner.id}>{partner.code} · {partner.name}</option>)}</select></label>
            <label>{documentNoLabel}<input required value={form.documentNo} onChange={event => setField('documentNo', event.target.value)}/></label>
            <label>Tanggal tagihan<input type="date" required value={form.documentDate} onChange={event => setField('documentDate', event.target.value)}/></label><label>Jatuh tempo<input type="date" required value={form.dueDate} onChange={event => setField('dueDate', event.target.value)}/></label>
            <label>Deskripsi barang/jasa<input required value={form.description} onChange={event => setField('description', event.target.value)}/></label>
            <label>Akun beban/HPP<select required value={form.accountId} onChange={event => setField('accountId', event.target.value)}><option value="">Pilih akun</option>{accounts.filter(account => ['expense','cogs'].includes(account.category)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <DimensionFields accountId={form.accountId} prefix="ap-line"/>
            <label>Akun kontrol hutang<select required value={form.controlAccountId} onChange={event => setField('controlAccountId', event.target.value)}><option value="">Pilih akun hutang tanpa dimensi wajib</option>{accounts.filter(account => account.category === 'liability' && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <label>Kode pajak pembelian<select value={form.taxCodeId} onChange={event => setField('taxCodeId', event.target.value)}><option value="">Tanpa pajak</option>{taxCodesFor('purchase').map(code => <option key={code.id} value={code.id}>{code.code} · {code.rate}%</option>)}</select></label>
            <label>Kuantitas<input type="number" min="0.0001" step="0.0001" required value={form.quantity} onChange={event => setField('quantity', event.target.value)}/></label><label>Harga satuan<input type="number" min="0.01" step="0.01" required value={form.unitPrice} onChange={event => setField('unitPrice', event.target.value)}/></label>
            <MemberFields/><button className="primary-btn compact" disabled={busy || !approvalPairAvailable}>Ajukan tagihan</button>
          </form>
        </section>
      </div>
      <section className="panel workflow-panel ops-table"><PanelHead title="Daftar tagihan" subtitle={`${data.documents.length} tagihan terbaru · saldo berasal dari data asli Supabase`}/>
        <DataTable columns={['Nomor','Vendor','Tanggal','Jatuh tempo','Total','Status']} rows={data.documents.map(row => [row.bill_no, partners.find(partner => partner.id === row.vendor_id)?.name || '—', row.bill_date, row.due_date, money(row.total), row.status])}/>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Bayar tagihan" subtitle="Pembayaran parsial/penuh dialokasikan ke satu tagihan dan diposting setelah approval."/>
        <form className="workflow-form ops-inline-form" onSubmit={event => { event.preventDefault(); void rpc('submit_ap_payment', { p_bill_id: form.targetDocumentId, p_cash_bank_account_id: form.cashAccountId, p_payment_no: form.paymentNo, p_payment_date: form.paymentDate, p_amount: Number(form.amount), p_checker_id: form.checkerId, p_approver_id: form.approverId }, 'Pembayaran diajukan dan menunggu approval.'); }}>
          <label>Tagihan<select required value={form.targetDocumentId} onChange={event => setField('targetDocumentId', event.target.value)}><option value="">Pilih tagihan</option>{data.documents.filter(row => ['approved','partially_paid'].includes(String(row.status))).map(row => <option key={String(row.id)} value={String(row.id)}>{String(row.bill_no)} · {partners.find(partner => partner.id === row.vendor_id)?.name} · {money(row.total)}</option>)}</select></label>
          <label>Rekening pembayaran<select required value={form.cashAccountId} onChange={event => setField('cashAccountId', event.target.value)}><option value="">Pilih rekening</option>{cashAccountsWithoutDimensions.map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
          <label>No. pembayaran<input required value={form.paymentNo} onChange={event => setField('paymentNo', event.target.value)}/></label><label>Tanggal<input type="date" required value={form.paymentDate} onChange={event => setField('paymentDate', event.target.value)}/></label>
          <label>Jumlah<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={event => setField('amount', event.target.value)}/></label><MemberFields/>
          <button className="primary-btn compact" disabled={busy || !approvalPairAvailable}>Ajukan pembayaran</button>
        </form>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Pembayaran tercatat" subtitle="Status berubah menjadi paid setelah approver mem-post jurnal."/>
        <DataTable columns={['No. pembayaran','Tanggal','Jumlah','Status']} rows={data.payments.map(row => [row.payment_no,row.payment_date,money(row.amount),row.status])}/>
      </section>
    </>}

    {moduleId === 'ar' && <>
      <div className="ops-grid">
        <section className="panel workflow-panel"><PanelHead title="Master pelanggan" subtitle="Pelanggan menjadi relasi wajib setiap invoice."/>
          <form className="workflow-form" onSubmit={event => { event.preventDefault(); void createMaster('customer', { code: form.code, name: form.name, tax_number: form.taxNumber, payment_terms_days: Number(form.terms) }, 'Pelanggan tersimpan.'); }}>
            <label>Kode pelanggan<input required value={form.code} onChange={event => setField('code', event.target.value)}/></label><label>Nama pelanggan<input required value={form.name} onChange={event => setField('name', event.target.value)}/></label>
            <label>NPWP (opsional)<input value={form.taxNumber} onChange={event => setField('taxNumber', event.target.value)}/></label><label>Termin pembayaran (hari)<input type="number" min="0" value={form.terms} onChange={event => setField('terms', event.target.value)}/></label>
            <button className="primary-btn compact" disabled={busy}>Simpan pelanggan</button>
          </form>
        </section>
        <section className="panel workflow-panel"><PanelHead title="Ajukan invoice pelanggan" subtitle="Hitung pajak penjualan dan jurnal piutang secara otomatis."/>
          <form className="workflow-form" onSubmit={event => { event.preventDefault(); void rpc('submit_ar_invoice', {
            p_customer_id: form.partnerId, p_invoice_no: form.documentNo, p_invoice_date: form.documentDate, p_due_date: form.dueDate,
            p_control_account_id: form.controlAccountId, p_lines: [{ description: form.description, account_id: form.accountId, tax_code_id: form.taxCodeId || null, quantity: Number(form.quantity), unit_price: Number(form.unitPrice), dimensions: accountDimensions(form.accountId, 'ar-line') }],
            p_checker_id: form.checkerId, p_approver_id: form.approverId,
          }, 'Invoice diajukan dan menunggu approval.'); }}>
            <label>Pelanggan<select required value={form.partnerId} onChange={event => setField('partnerId', event.target.value)}><option value="">Pilih pelanggan</option>{partners.map(partner => <option key={partner.id} value={partner.id}>{partner.code} · {partner.name}</option>)}</select></label>
            <label>{documentNoLabel}<input required value={form.documentNo} onChange={event => setField('documentNo', event.target.value)}/></label>
            <label>Tanggal invoice<input type="date" required value={form.documentDate} onChange={event => setField('documentDate', event.target.value)}/></label><label>Jatuh tempo<input type="date" required value={form.dueDate} onChange={event => setField('dueDate', event.target.value)}/></label>
            <label>Deskripsi barang/jasa<input required value={form.description} onChange={event => setField('description', event.target.value)}/></label>
            <label>Akun pendapatan<select required value={form.accountId} onChange={event => setField('accountId', event.target.value)}><option value="">Pilih akun</option>{accounts.filter(account => account.category === 'revenue').map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <DimensionFields accountId={form.accountId} prefix="ar-line"/>
            <label>Akun kontrol piutang<select required value={form.controlAccountId} onChange={event => setField('controlAccountId', event.target.value)}><option value="">Pilih akun piutang tanpa dimensi wajib</option>{accounts.filter(account => account.category === 'asset' && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <label>Kode pajak penjualan<select value={form.taxCodeId} onChange={event => setField('taxCodeId', event.target.value)}><option value="">Tanpa pajak</option>{taxCodesFor('sales').map(code => <option key={code.id} value={code.id}>{code.code} · {code.rate}%</option>)}</select></label>
            <label>Kuantitas<input type="number" min="0.0001" step="0.0001" required value={form.quantity} onChange={event => setField('quantity', event.target.value)}/></label><label>Harga satuan<input type="number" min="0.01" step="0.01" required value={form.unitPrice} onChange={event => setField('unitPrice', event.target.value)}/></label>
            <MemberFields/><button className="primary-btn compact" disabled={busy || !approvalPairAvailable}>Ajukan invoice</button>
          </form>
        </section>
      </div>
      <section className="panel workflow-panel ops-table"><PanelHead title="Daftar invoice" subtitle={`${data.documents.length} invoice terbaru`}/>
        <DataTable columns={['Nomor','Pelanggan','Tanggal','Jatuh tempo','Total','Status']} rows={data.documents.map(row => [row.invoice_no, partners.find(partner => partner.id === row.customer_id)?.name || '—', row.invoice_date, row.due_date, money(row.total), row.status])}/>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Catat penerimaan pelanggan" subtitle="Penerimaan parsial/penuh dialokasikan ke invoice dan menunggu approval."/>
        <form className="workflow-form ops-inline-form" onSubmit={event => { event.preventDefault(); void rpc('submit_ar_receipt', { p_invoice_id: form.targetDocumentId, p_cash_bank_account_id: form.cashAccountId, p_receipt_no: form.paymentNo, p_receipt_date: form.paymentDate, p_amount: Number(form.amount), p_checker_id: form.checkerId, p_approver_id: form.approverId }, 'Penerimaan diajukan dan menunggu approval.'); }}>
          <label>Invoice<select required value={form.targetDocumentId} onChange={event => setField('targetDocumentId', event.target.value)}><option value="">Pilih invoice</option>{data.documents.filter(row => ['approved','partially_paid'].includes(String(row.status))).map(row => <option key={String(row.id)} value={String(row.id)}>{String(row.invoice_no)} · {partners.find(partner => partner.id === row.customer_id)?.name} · {money(row.total)}</option>)}</select></label>
          <label>Rekening penerimaan<select required value={form.cashAccountId} onChange={event => setField('cashAccountId', event.target.value)}><option value="">Pilih rekening</option>{cashAccountsWithoutDimensions.map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
          <label>No. penerimaan<input required value={form.paymentNo} onChange={event => setField('paymentNo', event.target.value)}/></label><label>Tanggal<input type="date" required value={form.paymentDate} onChange={event => setField('paymentDate', event.target.value)}/></label>
          <label>Jumlah<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={event => setField('amount', event.target.value)}/></label><MemberFields/>
          <button className="primary-btn compact" disabled={busy || !approvalPairAvailable}>Ajukan penerimaan</button>
        </form>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Penerimaan tercatat" subtitle="Status berubah setelah approver menyetujui jurnal."/>
        <DataTable columns={['No. penerimaan','Tanggal','Jumlah','Status']} rows={data.payments.map(row => [row.receipt_no,row.receipt_date,money(row.amount),row.status])}/>
      </section>
    </>}

    {moduleId === 'cash' && <>
      <div className="ops-grid">
        <section className="panel workflow-panel"><PanelHead title="Daftarkan rekening kas/bank" subtitle="Petakan setiap rekening operasional ke akun aset buku besar."/>
          <form className="workflow-form" onSubmit={event => { event.preventDefault(); void createMaster('cash_bank', { code: form.cashCode, name: form.cashName, account_type: form.cashType, currency_code: form.currency, account_id: form.accountId }, 'Rekening kas/bank tersimpan.'); }}>
            <label>Kode rekening<input required value={form.cashCode} onChange={event => setField('cashCode', event.target.value)}/></label><label>Nama rekening<input required value={form.cashName} onChange={event => setField('cashName', event.target.value)}/></label>
            <label>Jenis<select value={form.cashType} onChange={event => setField('cashType', event.target.value)}><option value="bank">Bank</option><option value="cash">Kas</option></select></label><label>Mata uang<input maxLength={3} value={form.currency} onChange={event => setField('currency', event.target.value.toUpperCase())}/></label>
            <label>Akun buku besar<select required value={form.accountId} onChange={event => setField('accountId', event.target.value)}><option value="">Pilih akun aset tanpa dimensi wajib</option>{accounts.filter(account => account.category === 'asset' && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <button className="primary-btn compact" disabled={busy}>Simpan rekening</button>
          </form>
        </section>
        <section className="panel workflow-panel"><PanelHead title="Transfer antar rekening" subtitle="Transfer harus dalam mata uang yang sama; jurnal dibuat otomatis setelah approval."/>
          <form className="workflow-form" onSubmit={event => { event.preventDefault(); void rpc('submit_cash_bank_transfer', { p_transfer_no: form.transferNo, p_transfer_date: form.transferDate, p_source_account_id: form.sourceCashId, p_destination_account_id: form.destinationCashId, p_amount: Number(form.amount), p_memo: form.memo, p_checker_id: form.checkerId, p_approver_id: form.approverId }, 'Transfer kas/bank diajukan.'); }}>
            <label>No. transfer<input required value={form.transferNo} onChange={event => setField('transferNo', event.target.value)}/></label><label>Tanggal<input type="date" required value={form.transferDate} onChange={event => setField('transferDate', event.target.value)}/></label>
            <label>Dari rekening<select required value={form.sourceCashId} onChange={event => setField('sourceCashId', event.target.value)}><option value="">Pilih sumber</option>{cashAccountsWithoutDimensions.map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
              <label>Ke rekening<select required value={form.destinationCashId} onChange={event => setField('destinationCashId', event.target.value)}><option value="">Pilih tujuan</option>{cashAccountsWithoutDimensions.filter(account => account.id !== form.sourceCashId).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <label>Jumlah<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={event => setField('amount', event.target.value)}/></label><label>Keterangan<input required value={form.memo} onChange={event => setField('memo', event.target.value)}/></label>
            <MemberFields/><button className="primary-btn compact" disabled={busy || !approvalPairAvailable || cashAccounts.length < 2}>Ajukan transfer</button>
          </form>
        </section>
      </div>
      <section className="panel workflow-panel ops-table"><PanelHead title="Rekening terdaftar" subtitle={`${cashAccounts.length} rekening kas/bank aktif`}/>
        <DataTable columns={['Kode','Nama','Jenis','Mata uang','Akun GL']} rows={cashAccounts.map(account => [account.code,account.name,account.account_type,account.currency_code,accounts.find(item => item.id === account.account_id)?.code || '—'])}/>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Transfer tersimpan" subtitle="Jurnal transfer hanya masuk ke buku besar setelah approval."/>
        <DataTable columns={['No. transfer','Tanggal','Sumber','Tujuan','Jumlah','Status']} rows={data.transfers.map(row => [row.transfer_no,row.transfer_date,cashAccounts.find(account => account.id === row.source_account_id)?.name || '—',cashAccounts.find(account => account.id === row.destination_account_id)?.name || '—',money(row.amount),row.status])}/>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Jurnal terbaru" subtitle="Jurnal kas, bank, hutang, dan piutang yang sudah terposting."/>
        <DataTable columns={['No. jurnal','Tanggal','Keterangan','Status']} rows={data.documents.map(row => [row.journal_no,row.entry_date,row.memo,row.status])}/>
      </section>
    </>}

    {moduleId === 'inventory' && <>
      <div className="ops-grid">
        <section className="panel workflow-panel"><PanelHead title="Master barang persediaan" subtitle="Pemetaan akun persediaan dan HPP digunakan otomatis pada pergerakan."/>
          <form className="workflow-form" onSubmit={event => { event.preventDefault(); void createMaster('inventory_item', { code: form.sku, name: form.name, unit_of_measure: form.uom, costing_method: form.costing, inventory_account_id: form.inventoryAccountId, cogs_account_id: form.cogsAccountId }, 'Barang persediaan tersimpan.'); }}>
            <label>SKU<input required value={form.sku} onChange={event => setField('sku', event.target.value)}/></label><label>Nama barang<input required value={form.name} onChange={event => setField('name', event.target.value)}/></label>
            <label>Satuan<input required value={form.uom} onChange={event => setField('uom', event.target.value)}/></label><label>Metode biaya<select value={form.costing} onChange={event => setField('costing', event.target.value)}><option value="weighted_average">Rata-rata tertimbang</option><option value="fifo">FIFO</option></select></label>
            <label>Akun persediaan<select required value={form.inventoryAccountId} onChange={event => setField('inventoryAccountId', event.target.value)}><option value="">Pilih akun aset tanpa dimensi wajib</option>{accounts.filter(account => account.category === 'asset' && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <label>Akun HPP<select required value={form.cogsAccountId} onChange={event => setField('cogsAccountId', event.target.value)}><option value="">Pilih akun HPP/beban tanpa dimensi wajib</option>{accounts.filter(account => ['cogs','expense'].includes(account.category) && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <button className="primary-btn compact" disabled={busy}>Simpan barang</button>
          </form>
        </section>
        <section className="panel workflow-panel"><PanelHead title="Master lokasi" subtitle="Stok dihitung terpisah per lokasi."/>
          <form className="workflow-form" onSubmit={event => { event.preventDefault(); void createMaster('inventory_location', { code: form.locationCode, name: form.locationName }, 'Lokasi persediaan tersimpan.'); }}>
            <label>Kode lokasi<input required value={form.locationCode} onChange={event => setField('locationCode', event.target.value)}/></label><label>Nama lokasi<input required value={form.locationName} onChange={event => setField('locationName', event.target.value)}/></label>
            <button className="primary-btn compact" disabled={busy}>Simpan lokasi</button>
          </form>
        </section>
      </div>
      <section className="panel workflow-panel ops-table"><PanelHead title="Ajukan pergerakan stok" subtitle="Penerimaan menambah nilai persediaan; pengeluaran memakai rata-rata tertimbang atau lapisan FIFO."/>
        <form className="workflow-form ops-inline-form" onSubmit={event => { event.preventDefault(); void rpc('submit_inventory_movement', { p_item_id: form.itemId, p_location_id: form.locationId, p_movement_type: form.movementType, p_quantity: Number(form.movementQuantity), p_unit_cost: form.movementType === 'receipt' ? Number(form.unitCost) : null, p_effective_date: form.movementDate, p_reference: form.reference, p_offset_account_id: form.offsetAccountId || null, p_checker_id: form.checkerId, p_approver_id: form.approverId }, 'Pergerakan stok diajukan dan menunggu approval.'); }}>
          <label>Barang<select required value={form.itemId} onChange={event => setField('itemId', event.target.value)}><option value="">Pilih barang</option>{itemsWithoutDimensions.map(item => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}</select></label>
          <label>Lokasi<select required value={form.locationId} onChange={event => setField('locationId', event.target.value)}><option value="">Pilih lokasi</option>{locations.map(location => <option key={location.id} value={location.id}>{location.code} · {location.name}</option>)}</select></label>
          <label>Jenis<select value={form.movementType} onChange={event => setField('movementType', event.target.value)}><option value="receipt">Penerimaan</option><option value="issue">Pengeluaran</option></select></label>
          <label>Kuantitas<input type="number" min="0.0001" step="0.0001" required value={form.movementQuantity} onChange={event => setField('movementQuantity', event.target.value)}/></label>
          {form.movementType === 'receipt' && <><label>Biaya per unit<input type="number" min="0.0001" step="0.0001" required value={form.unitCost} onChange={event => setField('unitCost', event.target.value)}/></label><label>Akun offset / GRNI<select required value={form.offsetAccountId} onChange={event => setField('offsetAccountId', event.target.value)}><option value="">Pilih hutang/equity</option>{accounts.filter(account => ['liability','equity'].includes(account.category) && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label></>}
          <label>Tanggal<input type="date" required value={form.movementDate} onChange={event => setField('movementDate', event.target.value)}/></label><label>Referensi<input value={form.reference} onChange={event => setField('reference', event.target.value)}/></label>
          <MemberFields/><button className="primary-btn compact" disabled={busy || !approvalPairAvailable}>Ajukan pergerakan</button>
        </form>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Saldo per lokasi" subtitle="Saldo dan nilai persediaan dari inventory_balances."/>
        <DataTable columns={['SKU','Barang','Lokasi','Kuantitas','Nilai buku']} rows={data.balances.map(row => { const item = items.find(value => value.id === row.item_id); return [item?.sku || '—',item?.name || '—',locations.find(value => value.id === row.location_id)?.name || '—',`${row.quantity} ${item?.unit_of_measure || ''}`,money(row.inventory_value)]; })}/>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Pergerakan terbaru" subtitle="Penerimaan/pengeluaran diposting setelah dua tahap approval."/>
        <DataTable columns={['Barang','Lokasi','Jenis','Kuantitas','Biaya/unit','Tanggal','Status']} rows={data.movements.map(row => [items.find(item => item.id === row.item_id)?.sku || '—',locations.find(location => location.id === row.location_id)?.name || '—',row.movement_type,row.quantity,money(row.unit_cost),row.effective_date,row.status])}/>
      </section>
    </>}

    {moduleId === 'assets' && <>
      <section className="panel workflow-panel ops-table"><PanelHead title="Ajukan perolehan aset tetap" subtitle="Aset baru aktif setelah jurnal perolehan disetujui approver."/>
        <form className="workflow-form ops-inline-form" onSubmit={event => { event.preventDefault(); void rpc('submit_fixed_asset_acquisition', {
          p_asset_code: form.assetCode, p_name: form.assetName, p_acquired_on: form.acquiredOn, p_cost: Number(form.assetCost),
          p_residual_value: Number(form.residualValue), p_useful_life_months: Number(form.usefulLife), p_depreciation_method: form.depreciationMethod,
          p_asset_account_id: form.assetAccountId, p_accumulated_account_id: form.accumulatedAccountId,
          p_expense_account_id: form.depreciationExpenseAccountId, p_cash_bank_account_id: form.cashAccountId,
          p_checker_id: form.checkerId, p_approver_id: form.approverId,
        }, 'Perolehan aset diajukan dan menunggu approval.'); }}>
          <label>Kode aset<input required value={form.assetCode} onChange={event => setField('assetCode', event.target.value)}/></label><label>Nama aset<input required value={form.assetName} onChange={event => setField('assetName', event.target.value)}/></label>
          <label>Tanggal perolehan<input type="date" required value={form.acquiredOn} onChange={event => setField('acquiredOn', event.target.value)}/></label><label>Nilai perolehan<input type="number" min="0.01" step="0.01" required value={form.assetCost} onChange={event => setField('assetCost', event.target.value)}/></label>
          <label>Nilai residu<input type="number" min="0" step="0.01" value={form.residualValue} onChange={event => setField('residualValue', event.target.value)}/></label><label>Umur manfaat (bulan)<input type="number" min="1" step="1" required value={form.usefulLife} onChange={event => setField('usefulLife', event.target.value)}/></label>
          <label>Metode penyusutan<select value={form.depreciationMethod} onChange={event => setField('depreciationMethod', event.target.value)}><option value="straight_line">Garis lurus</option><option value="declining_balance">Saldo menurun ganda</option></select></label>
          <label>Akun aset<select required value={form.assetAccountId} onChange={event => setField('assetAccountId', event.target.value)}><option value="">Pilih akun aset tanpa dimensi wajib</option>{accounts.filter(account => account.category === 'asset' && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
          <label>Akun akumulasi penyusutan<select required value={form.accumulatedAccountId} onChange={event => setField('accumulatedAccountId', event.target.value)}><option value="">Pilih akun kontra-aset tanpa dimensi wajib</option>{accounts.filter(account => account.category === 'asset' && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
          <label>Akun beban penyusutan<select required value={form.depreciationExpenseAccountId} onChange={event => setField('depreciationExpenseAccountId', event.target.value)}><option value="">Pilih akun beban tanpa dimensi wajib</option>{accounts.filter(account => ['expense','cogs'].includes(account.category) && !hasMandatoryDimensions(account.id)).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
          <label>Rekening pembayaran<select required value={form.cashAccountId} onChange={event => setField('cashAccountId', event.target.value)}><option value="">Pilih kas/bank</option>{cashAccountsWithoutDimensions.map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
          <MemberFields/><button className="primary-btn compact" disabled={busy || !approvalPairAvailable}>Ajukan perolehan aset</button>
        </form>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Ajukan penyusutan bulanan" subtitle="Menghitung beban berdasarkan metode aset, dibatasi nilai residu, lalu menunggu approval."/>
        <form className="workflow-form ops-inline-form" onSubmit={event => { event.preventDefault(); void rpc('submit_asset_depreciation', { p_period_year: Number(form.periodYear), p_period_month: Number(form.periodMonth), p_checker_id: form.checkerId, p_approver_id: form.approverId }, `Penyusutan ${form.periodYear}-${form.periodMonth} diajukan.`); }}>
          <label>Tahun<input type="number" min="1900" max="9999" required value={form.periodYear} onChange={event => setField('periodYear', event.target.value)}/></label><label>Bulan<input type="number" min="1" max="12" required value={form.periodMonth} onChange={event => setField('periodMonth', event.target.value)}/></label>
          <MemberFields/><button className="primary-btn compact" disabled={busy || !approvalPairAvailable}>Hitung &amp; ajukan</button>
        </form>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Register aset tetap" subtitle="Akumulasi penyusutan dan status aset diperbarui setelah approval."/>
        <DataTable columns={['Kode','Nama','Perolehan','Biaya','Residu','Akumulasi','Umur (bln)','Metode','Status']} rows={data.assets.map(row => [row.asset_code,row.name,row.acquired_on,money(row.cost),money(row.residual_value),money(row.accumulated_depreciation),row.useful_life_months,row.depreciation_method,row.status])}/>
      </section>
      <section className="panel workflow-panel ops-table"><PanelHead title="Riwayat penyusutan" subtitle="Satu run per organisasi per periode."/>
        <DataTable columns={['Periode','Status','Jurnal']} rows={data.depreciation.map(row => [`${row.period_year}-${String(row.period_month).padStart(2,'0')}`,row.status,row.posted_journal_entry_id || '—'])}/>
      </section>
    </>}
    <div className="workflow-success workflow-rule-note">Setiap submit membuat jurnal draft dan relasi ke transaksi sumber. Approval akhir mem-post jurnal dan memperbarui status/saldo dalam transaksi database yang sama; penolakan membatalkan dokumen dan melepas reservasi stok.</div>
  </div>;

  function taxCodesFor(type: 'purchase' | 'sales') {
    return taxOptions.filter(option => option.tax_type === type && option.tax_account_id && !hasMandatoryDimensions(option.tax_account_id));
  }
}

function PanelHead({ title, subtitle }: { title: string; subtitle: string }) {
  return <div className="panel-head"><div><h2>{title}</h2><p>{subtitle}</p></div></div>;
}

function DataTable({ columns, rows }: { columns: string[]; rows: unknown[][] }) {
  return <div className="table-wrap"><table><thead><tr>{columns.map(column => <th key={column}>{column.toUpperCase()}</th>)}</tr></thead><tbody>
    {rows.length ? rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell === null || cell === undefined || cell === '' ? '—' : String(cell)}</td>)}</tr>)
      : <tr><td className="module-empty" colSpan={columns.length}>Belum ada data di Supabase.</td></tr>}
  </tbody></table></div>;
}

function money(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(amount) : '—';
}
