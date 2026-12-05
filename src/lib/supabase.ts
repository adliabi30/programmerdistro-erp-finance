import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const isConfigured = Boolean(url && anonKey);
export const supabase = isConfigured ? createClient(url!, anonKey!) : null;

export type Account = { id: string; code: string; name: string; category: string; normal_side: 'debit' | 'credit' };
export type Journal = { id: string; journal_no: string; memo: string; entry_date: string; status: string; created_at: string };

export const money = (value: number) => new Intl.NumberFormat('id-ID', {
  style: 'currency', currency: 'IDR', maximumFractionDigits: 0,
}).format(value || 0);
