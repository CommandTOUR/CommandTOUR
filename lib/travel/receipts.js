// The original documents behind imported trips: files in the private travel-receipts bucket, linked to trips by public.trip_files.
// One file can serve several trips (a round trip, two passengers). A stored file is removed by sweepReceipts once no trip points at it.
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

// Remove the files the database says nothing points at any more (see migration 20261130100000). This is the ONLY place files are deleted.
// Safe to run any time, from any ops user. Returns the number removed; 0 when the cleanup SQL has not been run.
export async function sweepReceipts(supabase) {
  const { data, error } = await supabase.rpc('receipts_to_remove')
  if (error) { console.warn('Receipt cleanup is not available:', error.message); return 0 }
  const paths = (data || []).map(r => r.storage_path)
  if (!paths.length) return 0
  await must(supabase.storage.from(RECEIPT_BUCKET).remove(paths), 'Remove receipts')
  await must(supabase.from('receipt_cleanup').delete().in('storage_path', paths), 'Clear receipt cleanup')
  return paths.length
}
