// Matching a name printed on a ticket to a staff member. Pure.
// Tickets write names many ways: "ALBERT/MARK MR", "Mark A. Albert", "albert, mark".
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'mstr', 'jr', 'sr', 'ii', 'iii', 'iv'])

export function nameParts(printed) {
  let text = String(printed || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const swapped = /[\/,]/.exec(text) // LAST/FIRST or "Last, First"
  if (swapped) text = `${text.slice(swapped.index + 1)} ${text.slice(0, swapped.index)}`
  let words = text.replace(/[^a-z\s'-]/g, ' ').split(/[\s-]+/).map(w => w.replace(/'/g, '')).filter(Boolean)
  // a title stuck to the first name, as in "MARKMR"
  words = words.map((w, i) => (i === 0 && w.length > 5 && /(mr|mrs|ms)$/.test(w) && swapped ? w.replace(/(mrs|mr|ms)$/, '') : w))
  words = words.filter(w => !TITLES.has(w))
  return { words, first: words[0] || '', last: words.length > 1 ? words[words.length - 1] : '' }
}

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = keep
    }
  }
  return row[b.length]
}
const similar = (a, b) => (!a || !b ? 0 : 1 - distance(a, b) / Math.max(a.length, b.length))
// first names: the same, a short form ("Alex" for "Alexandria"), an initial, or a close spelling
function firstScore(a, b) {
  if (a === b) return 1
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length >= 3 && long.startsWith(short)) return 0.9
  if (short.length === 1 && long.startsWith(short)) return 0.7
  return similar(a, b)
}

// 0..1: how likely the printed name is this person
export function nameScore(printed, candidate) {
  const a = nameParts(printed), b = nameParts(candidate)
  if (!a.words.length || !b.words.length) return 0
  if (a.words.join(' ') === b.words.join(' ')) return 1
  if (!a.last || !b.last) return similar(a.words.join(''), b.words.join('')) * 0.8
  // surname: the same, or one part of a double-barrelled name
  const last = Math.max(similar(a.last, b.last), a.words.slice(1).includes(b.last) || b.words.slice(1).includes(a.last) ? 0.95 : 0)
  if (last < 0.8) return Math.min(last, 0.5)
  // middle names on the ticket are ignored; "AlbertMark" run together is handled by comparing the first word
  return Math.round((last * 0.55 + firstScore(a.first, b.first) * 0.45) * 1000) / 1000
}

export const staffNames = (s) => [...new Set([
  `${s.first_name || ''} ${s.last_name || ''}`.trim(), s.display_name || '',
  `${s.passport_given_names || ''} ${s.passport_surname || ''}`.trim(), s.passport_name || '',
].filter(Boolean))]

export const MATCH_THRESHOLD = 0.82

// The best person for a printed name, preferring people on the event. Returns { staffId | null, score, reason }.
export function matchPassenger(printed, staff, eventIds = new Set()) {
  const scored = staff.map(s => ({ id: s.id, onEvent: eventIds.has(s.id), score: Math.max(0, ...staffNames(s).map(n => nameScore(printed, n))) }))
    .filter(x => x.score >= MATCH_THRESHOLD)
    .sort((x, y) => (y.score + (y.onEvent ? 0.03 : 0)) - (x.score + (x.onEvent ? 0.03 : 0)))
  if (!scored.length) return { staffId: null, score: 0, reason: 'not_found' }
  const [best, next] = scored
  if (next && best.onEvent === next.onEvent && best.score - next.score < 0.03) return { staffId: null, score: best.score, reason: 'ambiguous' }
  return { staffId: best.id, score: best.score, reason: 'matched' }
}
