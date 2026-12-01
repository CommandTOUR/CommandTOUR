// What "Save" on the master schedule's side panel writes: the event's own fields, including its booking note, and its shows.
// It never writes the event's notes (the Notes tab, table event_notes). Takes the caller's Supabase client.

export const showTime = (show) => `${show.show_hour}:${show.show_minute} ${show.show_ampm}`

export async function savePanel(supabase, { eventId, status, loadInDate, bookingNote, venuePatch, shows, initialShows }) {
  const { data: event, error } = await supabase.from('events').update({
    status, load_in_date: loadInDate || null, booking_note: bookingNote,
    ...(venuePatch ? { venue_id: venuePatch.venue_id, venue_name: venuePatch.venue_name, city: venuePatch.city, state: venuePatch.state, country: venuePatch.country || null } : {}),
  }).eq('id', eventId).select().single()
  if (error) return { event: null, error: 'Failed to save: ' + error.message }

  const showErrors = []
  for (const show of shows) {
    if (!show.id) {
      if (!show.show_date) continue
      const { error: added } = await supabase.from('show_list').insert([{ event_id: eventId, show_date: show.show_date, show_time: showTime(show) }]).select().single()
      if (added) showErrors.push(added.message)
    } else {
      const before = initialShows.find(s => s.id === show.id)
      if (!before || (before.show_date === show.show_date && showTime(before) === showTime(show))) continue
      const { error: changed } = await supabase.from('show_list').update({ show_date: show.show_date, show_time: showTime(show) }).eq('id', show.id).select().single()
      if (changed) showErrors.push(changed.message)
    }
  }
  return showErrors.length ? { event, error: 'Show save failed: ' + showErrors[0] } : { event, error: null }
}
