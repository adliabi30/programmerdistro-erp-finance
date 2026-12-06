import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export const runtime = 'nodejs';

type SuperAdminContext = {
  user: User;
  admin: SupabaseClient<any, 'public'>;
  isSuperAdmin: boolean;
  organizationId: string | null;
};

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function authorize(request: NextRequest): Promise<SuperAdminContext | NextResponse> {
  const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!projectUrl || !publishableKey) return jsonError('Konfigurasi Supabase server belum lengkap.', 503);

  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return jsonError('Sesi login diperlukan.', 401);

  const authClient = createClient(projectUrl, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return jsonError('Sesi login tidak valid atau sudah kedaluwarsa.', 401);

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return jsonError('SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.', 503);
  const admin = createClient(projectUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: isSuperAdmin, error: roleError } = await authClient.rpc('is_platform_super_admin');
  if (roleError) {
    return jsonError(`Gagal memverifikasi role Super Admin melalui RPC is_platform_super_admin: ${roleError.message}. Pastikan migrasi 202612050009_user_access_master.sql sudah diterapkan dan fungsi dapat diakses role authenticated.`, 503);
  }
  const { data: memberships, error: membershipError } = await admin
    .from('memberships')
    .select('organization_id,role')
    .eq('user_id', authData.user.id)
    .order('created_at');
  if (membershipError) return jsonError(`Gagal memeriksa keanggotaan organisasi: ${membershipError.message}`, 500);

  const membershipRows = memberships || [];
  const { data: accessRows, error: accessError } = membershipRows.length
    ? await admin
      .from('organization_user_access')
      .select('organization_id,access_role,status')
      .eq('user_id', authData.user.id)
      .in('organization_id', membershipRows.map(membership => membership.organization_id))
    : { data: [], error: null };
  if (accessError) return jsonError(`Gagal memeriksa status anggota organisasi: ${accessError.message}`, 500);

  let organizationId: string | null = null;
  let isOrganizationAdmin = false;
  for (const membership of membershipRows) {
    const access = (accessRows || []).find(row => row.organization_id === membership.organization_id);
    if (access?.status === 'active' && isSuperAdmin) {
      organizationId = membership.organization_id;
      break;
    }
    if (access?.status === 'active' && membership.role === 'admin' && access.access_role === 'admin') {
      organizationId = membership.organization_id;
      isOrganizationAdmin = true;
      break;
    }
  }
  if (!isSuperAdmin && !isOrganizationAdmin) return jsonError('Akses hanya untuk Super Admin atau Admin organisasi aktif.', 403);
  return { user: authData.user, admin, isSuperAdmin, organizationId };
}

function isResponse(value: SuperAdminContext | NextResponse): value is NextResponse {
  return value instanceof NextResponse;
}

export async function GET(request: NextRequest) {
  const context = await authorize(request);
  if (isResponse(context)) return context;
  if (!context.isSuperAdmin) return jsonError('Daftar seluruh organisasi hanya tersedia untuk Super Admin.', 403);

  const { data, error } = await context.admin
    .from('organizations')
    .select('id,name')
    .order('name');
  if (error) return jsonError(`Gagal memuat organisasi: ${error.message}`, 500);
  return NextResponse.json({ organizations: data || [] });
}

export async function POST(request: NextRequest) {
  const context = await authorize(request);
  if (isResponse(context)) return context;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonError('Body request harus berupa JSON yang valid.', 400);
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return jsonError('Body request harus berupa objek JSON.', 400);
  }
  const body = rawBody as { email?: unknown; role?: unknown; organization_id?: unknown };

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = body.role;
  const organizationId = typeof body.organization_id === 'string'
    ? body.organization_id
    : context.organizationId || '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonError('Alamat email tidak valid.', 400);
  if (role !== 'admin' && role !== 'finance') return jsonError('Role harus admin atau finance.', 400);
  if (!context.isSuperAdmin && role !== 'finance') {
    return jsonError('Admin organisasi hanya dapat menambahkan pengguna dengan role Finance.', 403);
  }
  if (!context.isSuperAdmin && organizationId !== context.organizationId) {
    return jsonError('Admin organisasi hanya dapat menambahkan pengguna ke organisasinya sendiri.', 403);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organizationId)) {
    return jsonError('Organisasi tidak valid.', 400);
  }

  const { data: organization, error: organizationError } = await context.admin
    .from('organizations')
    .select('id')
    .eq('id', organizationId)
    .maybeSingle();
  if (organizationError) return jsonError(`Gagal memeriksa organisasi: ${organizationError.message}`, 500);
  if (!organization) return jsonError('Organisasi tidak ditemukan.', 404);

  let targetUser: User | null = null;
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await context.admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return jsonError(`Gagal mencari pengguna Supabase Auth: ${error.message}`, 500);
    targetUser = data.users.find(user => user.email?.toLowerCase() === email) || null;
    if (targetUser || data.users.length < 1000) break;
    if (page === 100) return jsonError('Pencarian pengguna melewati batas aman. Hubungi administrator sistem.', 503);
  }

  let invited = false;
  if (!targetUser) {
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
    const inviteToken = randomBytes(32).toString('hex');
    const { error: expiredInvitesError } = await context.admin
      .from('super_admin_pending_invites')
      .delete()
      .lt('expires_at', new Date().toISOString());
    if (expiredInvitesError) {
      return jsonError(`Gagal menyiapkan undangan. Pastikan migrasi undangan super admin sudah diterapkan: ${expiredInvitesError.message}`, 500);
    }
    const { error: pendingInviteError } = await context.admin
      .from('super_admin_pending_invites')
      .insert({
        invite_token: inviteToken,
        email,
        organization_id: organizationId,
        role,
        invited_by: context.user.id,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
    if (pendingInviteError) {
      return jsonError(`Gagal menyiapkan undangan aman: ${pendingInviteError.message}`, 500);
    }
    const { data, error } = await context.admin.auth.admin.inviteUserByEmail(email, {
      redirectTo: new URL('/login', baseUrl).toString(),
      data: { finance_super_admin_invite_token: inviteToken },
    });
    if (error || !data.user) {
      const { error: cleanupError } = await context.admin
        .from('super_admin_pending_invites')
        .delete()
        .eq('invite_token', inviteToken);
      const cleanupNote = cleanupError ? ` Pembersihan undangan tertunda juga gagal: ${cleanupError.message}` : '';
      return jsonError(`Gagal mengirim undangan Auth: ${error?.message || 'Supabase tidak mengembalikan user.'}${cleanupNote}`, 502);
    }
    targetUser = data.user;
    invited = true;
    const { error: cleanupError } = await context.admin
      .from('super_admin_pending_invites')
      .delete()
      .eq('invite_token', inviteToken);
    if (cleanupError) {
      return jsonError(`Undangan Auth sudah dikirim, tetapi pembersihan token undangan tertunda gagal: ${cleanupError.message}`, 500);
    }
  }

  const { data: existingMembership, error: membershipReadError } = await context.admin
    .from('memberships')
    .select('role')
    .eq('organization_id', organizationId)
    .eq('user_id', targetUser.id)
    .maybeSingle();
  if (membershipReadError) return jsonError(`Gagal memeriksa keanggotaan: ${membershipReadError.message}`, 500);

  const { error: membershipError } = await context.admin
    .from('memberships')
    .upsert(
      { organization_id: organizationId, user_id: targetUser.id, role },
      { onConflict: 'organization_id,user_id' },
    );
  if (membershipError) {
    const action = invited ? 'Undangan terkirim, tetapi penambahan ke organisasi gagal' : 'Penambahan ke organisasi gagal';
    return jsonError(`${action}: ${membershipError.message}`, 500);
  }

  const { data: accessRow, error: accessError } = await context.admin
    .from('organization_user_access')
    .update({
      access_role: role,
      status: 'active',
      can_finance: true,
      updated_by: context.user.id,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', organizationId)
    .eq('user_id', targetUser.id)
    .select('user_id')
    .maybeSingle();
  if (accessError || !accessRow) {
    return jsonError(`Keanggotaan berhasil disimpan, tetapi status akses gagal diaktifkan: ${accessError?.message || 'Rekaman akses tidak ditemukan.'}`, 500);
  }

  const action = invited || !existingMembership ? 'INSERT' : 'UPDATE';
  const { error: auditError } = await context.admin.from('audit_logs').insert({
    organization_id: organizationId,
    actor_id: context.user.id,
    action,
    table_name: 'memberships',
    before_data: !invited && existingMembership ? { user_id: targetUser.id, role: existingMembership.role } : null,
    after_data: { user_id: targetUser.id, email, role, status: 'active' },
  });
  if (auditError) {
    return jsonError(`Keanggotaan berhasil disimpan, tetapi audit log gagal: ${auditError.message}`, 500);
  }

  return NextResponse.json({
    email,
    role,
    invited,
    message: invited
      ? 'Undangan Auth terkirim dan role organisasi berhasil ditetapkan.'
      : 'Role organisasi berhasil ditetapkan untuk user yang sudah terdaftar.',
  }, { status: invited ? 201 : 200 });
}
