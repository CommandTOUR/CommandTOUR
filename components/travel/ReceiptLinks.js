'use client'

// "Receipt" links for a trip: each opens the stored document through a short-lived signed URL made with the user's session.
import { quickToast } from '@/lib/quickToast'
import { getSupabase } from '@/lib/supabase'
import { receiptUrl } from '@/lib/travel/receipts'
import { LINK_BTN } from './shared'

export default function ReceiptLinks({ receipts }) {
  const open = async (path) => {
    const tab = window.open('', '_blank') // opened now so the browser does not block it while the link is being made
    try {
      const url = await receiptUrl(getSupabase(), path)
      if (tab) { tab.opener = null; tab.location = url } else window.location.assign(url)
    } catch (e) { tab?.close(); console.error(e.message); quickToast('Could not open the receipt.') }
  }
  return (
    <span style={{ display: 'inline-flex', gap: 12, flexWrap: 'wrap' }}>
      {receipts.map((r, i) => <button key={r.id} type="button" title={r.file_name} onClick={() => open(r.storage_path)} style={LINK_BTN}>{receipts.length > 1 ? `Receipt ${i + 1}` : 'Receipt'}</button>)}
    </span>
  )
}
