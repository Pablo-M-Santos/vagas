import { NextRequest, NextResponse } from 'next/server';
import { fetchFilterOptions } from '@/lib/jobs-query';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const includeOld = ['1', 'true'].includes(
      request.nextUrl.searchParams.get('incluirAntigas') ?? '',
    );
    const payload = await fetchFilterOptions(includeOld);

    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=120' },
    });
  } catch (error) {
    console.error('[API /filters]', error);
    return NextResponse.json({ error: 'Falha ao carregar os filtros.' }, { status: 500 });
  }
}
