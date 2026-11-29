import { NextResponse } from 'next/server'
import { getSupabaseServer } from '@/lib/supabaseServer'
import { handleImport } from '@/lib/travel/importing/handler'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

// Reads one pasted or uploaded travel document with the Anthropic API and returns what it says. Saves nothing.
// Runs as the signed-in user; needs an ops role.
export async function POST(request) {
  const supabase = await getSupabaseServer()
  const { status, body } = await handleImport(request, {
    getUser: async () => (await supabase.auth.getUser()).data.user,
    getRole: async (userId) => (await supabase.from('user_profiles').select('role').eq('user_id', userId).maybeSingle()).data?.role || null,
    env: { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, ITINERARY_MODEL: process.env.ITINERARY_MODEL },
  })
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}
