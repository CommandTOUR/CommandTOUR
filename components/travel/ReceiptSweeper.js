'use client'

// Removes receipt files that no trip points at any more (a deleted trip, event or staff member, or an interrupted import).
// Runs shortly after the app opens and every few minutes while it stays open, for ops roles. Shows nothing.
import { useEffect } from 'react'
import { useProfile, isOps } from '@/lib/auth/profile'
import { getSupabase } from '@/lib/supabase'
import { sweepReceipts } from '@/lib/travel/receipts'

const FIRST_MS = 5000
const EVERY_MS = 3 * 60 * 1000

export default function ReceiptSweeper() {
  const { realRole } = useProfile() // the real role: View As never changes what the database allows
  const allowed = isOps(realRole)
  useEffect(() => {
    if (!allowed) return
    let running = false
    const sweep = async () => {
      if (running) return
      running = true
      try { await sweepReceipts(getSupabase()) } catch (e) { console.warn('Receipt cleanup:', e.message) }
      running = false
    }
    const first = setTimeout(sweep, FIRST_MS)
    const every = setInterval(sweep, EVERY_MS)
    return () => { clearTimeout(first); clearInterval(every) }
  }, [allowed])
  return null
}
