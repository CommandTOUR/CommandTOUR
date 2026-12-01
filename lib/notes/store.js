// Reading and writing an event's note (the Notes tab). Nothing else writes the event_notes table.
// Every function takes the caller's Supabase client, so row-level security applies.

export async function loadEventNote(supabase, eventId) {
  const { data, error } = await supabase.from('event_notes').select('content, updated_at').eq('event_id', eventId).maybeSingle()
  if (error) throw new Error(error.message)
  return { content: data?.content || '', updatedAt: data?.updated_at || null }
}

export async function saveEventNote(supabase, eventId, content, now = new Date().toISOString()) {
  const { error } = await supabase.from('event_notes').upsert({ event_id: eventId, content, updated_at: now }, { onConflict: 'event_id' })
  if (error) throw new Error(error.message)
  return now
}

// Holds what was typed until it is saved. It saves only after an edit (opening a note never rewrites it), reads the editor at the
// moment it is told about the edit if the editor is gone by save time, and keeps the text for another try when a save fails.
export function createNoteSaver({ save, delay = 500, onSaved = () => {}, onError = () => {}, timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) } }) {
  let waiting = null, timer = null, running = Promise.resolve()
  const flush = () => {
    if (timer) { timers.clear(timer); timer = null }
    const job = waiting
    if (!job) return running
    waiting = null
    const content = job.read()
    running = running.then(() => save(job.eventId, content)).then(
      (at) => onSaved(at, job.eventId),
      (error) => { waiting ||= { eventId: job.eventId, read: () => content }; onError(error) },
    )
    return running
  }
  return {
    edited(eventId, read) {
      waiting = { eventId, read }
      if (timer) timers.clear(timer)
      timer = timers.set(flush, delay)
    },
    flush,
    pending: () => !!waiting,
  }
}
