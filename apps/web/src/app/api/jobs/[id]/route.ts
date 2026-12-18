import { NextRequest, NextResponse } from 'next/server';
import { fetchJobById } from '@/lib/jobs-query';

export const dynamic = 'force-dynamic';

/** Detalhe de uma vaga para o drawer (descrição completa). */
export async function GET(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await ctx.params;
    const job = await fetchJobById(id);
    if (!job) {
      return NextResponse.json({ error: 'Vaga não encontrada.' }, { status: 404 });
    }
    return NextResponse.json(job, {
      headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' },
    });
  } catch (error) {
    console.error('[API /jobs/[id]]', error);
    return NextResponse.json({ error: 'Falha ao carregar a vaga.' }, { status: 500 });
  }
}
