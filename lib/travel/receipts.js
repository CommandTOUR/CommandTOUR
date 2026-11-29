// The original documents behind imported trips: files in the private travel-receipts bucket, linked to trips by public.trip_files.
// One file can serve several trips (a round trip, two passengers), so a stored file is removed only when no trip points at it.
// Uses the signed-in user's Supabase client; row-level security applies to the table and the bucket.
export const RECEIPT_BUCKET = 'travel-receipts'
const SIGNED_URL_SECONDS = 300

async function must(q, what) {
  const { data, error } = await q
  if (error) { const e = new Error(`${what}: ${error.message}`); e.cause = error; throw e }
  return data
}

// Upload once; returns { path, name, type } to link to each trip
export async function uploadReceipt(supabase, eventId, file, type) {
  const ext = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'text/plain': 'txt' }[type] || 'bin'
  const path = `${eventId}/${crypto.randomUUID()}.${ext}`
  await must(supabase.storage.from(RECEIPT_BUCKET).upload(path, file, { contentType: type, upsert: false }), 'Upload receipt')
  return { path, name: file.name || `Receipt.${ext}`, type }
}

export async function linkReceipt(supabase, tripId, stored) {
  await must(supabase.from('trip_files').insert([{ trip_id: tripId, storage_path: stored.path, file_name: stored.name, content_type: stored.type }]), 'Save receipt')
}

// The receipts of these trips, oldest first. An empty list when the table is not there yet (its SQL has not been run).
export async function listReceipts(supabase, tripIds) {
  if (!tripIds.length) return []
  const { data, error } = await supabase.from('trip_files').select('*').in('trip_id', tripIds).order('created_at', { ascending: true })
  if (error) { console.warn('Receipts are not available:', error.message); return [] }
  return data || []
}

export async function receiptUrl(supabase, path) {
  const data = await must(supabase.storage.from(RECEIPT_BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS), 'Open receipt')
  return data.signedUrl
}

// Delete stored files that no trip points at any more. Returns the paths removed.
export async function removeUnusedReceipts(supabase, paths) {
  const unique = [...new Set(paths)].filter(Boolean)
  if (!unique.length) return []
  const used = await must(supabase.from('trip_files').select('storage_path').in('storage_path', unique), 'Check receipts')
  const inUse = new Set((used || []).map(r => r.storage_path))
  const gone = unique.filter(p => !inUse.has(p))
  if (gone.length) await must(supabase.storage.from(RECEIPT_BUCKET).remove(gone), 'Remove receipt')
  return gone
}
