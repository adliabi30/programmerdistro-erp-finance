import { NextRequest, NextResponse } from 'next/server';
import {
  authorizeOrganizationAdmin,
  isOrganizationAdminResponse,
  jsonError,
} from '@/lib/server/organization-admin';

export const runtime = 'nodejs';

type OrganizationStatus = 'active' | 'archived';

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

async function readBody(request: NextRequest): Promise<Record<string, unknown> | NextResponse> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    return jsonError('Body request harus berupa JSON yang valid.', 400);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return jsonError('Body request harus berupa objek JSON.', 400);
  }
  return value as Record<string, unknown>;
}

export async function GET(request: NextRequest) {
  const context = await authorizeOrganizationAdmin(request);
  if (isOrganizationAdminResponse(context)) return context;
  if (!context.isSuperAdmin) return jsonError('Master organisasi hanya tersedia untuk Super Admin.', 403);

  const { data, error } = await context.admin
    .from('organizations')
    .select('id,name,status,created_at')
    .order('created_at', { ascending: false });
  if (error) return jsonError(`Gagal memuat organisasi: ${error.message}. Pastikan migrasi 202612050013_organization_master.sql sudah diterapkan.`, 500);
  return NextResponse.json({ organizations: data || [] });
}

export async function POST(request: NextRequest) {
  const context = await authorizeOrganizationAdmin(request);
  if (isOrganizationAdminResponse(context)) return context;
  if (!context.isSuperAdmin) return jsonError('Master organisasi hanya tersedia untuk Super Admin.', 403);

  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 120) {
    return jsonError('Nama organisasi harus terdiri dari 2 sampai 120 karakter.', 400);
  }

  const { data, error } = await context.admin.rpc('create_organization_with_starter_accounts', {
    p_name: name,
  });
  if (error) return jsonError(`Gagal membuat organisasi: ${error.message}`, 500);
  const organization = Array.isArray(data) ? data[0] : data;
  if (!organization) return jsonError('Organisasi tidak dibuat oleh database.', 500);
  return NextResponse.json({ organization }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const context = await authorizeOrganizationAdmin(request);
  if (isOrganizationAdminResponse(context)) return context;
  if (!context.isSuperAdmin) return jsonError('Master organisasi hanya tersedia untuk Super Admin.', 403);

  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const id = typeof body.id === 'string' ? body.id : '';
  const name = typeof body.name === 'string' ? body.name.trim() : undefined;
  const status = body.status;
  if (!isUuid(id)) return jsonError('ID organisasi tidak valid.', 400);
  if (name !== undefined && (name.length < 2 || name.length > 120)) {
    return jsonError('Nama organisasi harus terdiri dari 2 sampai 120 karakter.', 400);
  }
  if (status !== undefined && status !== 'active' && status !== 'archived') {
    return jsonError('Status organisasi harus aktif atau diarsipkan.', 400);
  }
  if (name === undefined && status === undefined) {
    return jsonError('Tidak ada perubahan organisasi yang dikirim.', 400);
  }

  const updates: { name?: string; status?: OrganizationStatus } = {};
  if (name !== undefined) updates.name = name;
  if (status !== undefined) updates.status = status;

  const { data, error } = await context.admin
    .from('organizations')
    .update(updates)
    .eq('id', id)
    .select('id,name,status,created_at')
    .maybeSingle();
  if (error) return jsonError(`Gagal memperbarui organisasi: ${error.message}`, 500);
  if (!data) return jsonError('Organisasi tidak ditemukan.', 404);
  return NextResponse.json({ organization: data });
}
