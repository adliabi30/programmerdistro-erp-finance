import { NextRequest, NextResponse } from 'next/server';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export type OrganizationAdminContext = {
  user: User;
  admin: SupabaseClient<any, 'public'>;
  isSuperAdmin: boolean;
  organizationId: string | null;
};

export function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function authorizeOrganizationAdmin(request: NextRequest): Promise<OrganizationAdminContext | NextResponse> {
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
  const { data: contextRows, error: contextError } = await authClient.rpc('get_current_organization_admin_context');
  if (contextError) {
    return jsonError(`Gagal memverifikasi akses organisasi: ${contextError.message}. Pastikan migrasi 202612050011_admin_access_context.sql sudah diterapkan.`, 503);
  }
  const currentContext = Array.isArray(contextRows) ? contextRows[0] : null;
  const isSuperAdmin = currentContext?.is_super_admin === true;
  const organizationId = typeof currentContext?.organization_id === 'string'
    ? currentContext.organization_id
    : null;
  if (!isSuperAdmin && !organizationId) {
    return jsonError('Akses hanya untuk Admin organisasi aktif atau Super Admin.', 403);
  }
  return { user: authData.user, admin, isSuperAdmin, organizationId };
}

export function isOrganizationAdminResponse(
  value: OrganizationAdminContext | NextResponse,
): value is NextResponse {
  return value instanceof NextResponse;
}
