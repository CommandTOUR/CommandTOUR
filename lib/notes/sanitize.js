// The one place saved note HTML is made safe, with DOMPurify and an allowlist: text formatting, lists, tables, line breaks and
// ordinary links. Everything else is removed, including scripts, event handlers, iframes, forms, images and javascript: links.
// Used when a note is shown, saved and pasted. It never changes what is stored until somebody edits the note.
import DOMPurify from 'dompurify'

export const ALLOWED_TAGS = ['a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'mark', 'small', 'sub', 'sup', 'br', 'p', 'div', 'span', 'font',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'hr', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td']
export const ALLOWED_ATTR = ['href', 'target', 'rel', 'title', 'color', 'face', 'size', 'align', 'style', 'start', 'type', 'colspan', 'rowspan']
// web, email and phone links, or an address with no scheme at all
const ALLOWED_URI = /^(?:(?:https?|mailto|tel):|(?![a-z][a-z0-9+.-]*:))/i
const STYLES = new Set(['color', 'background-color', 'font-size', 'font-weight', 'font-style', 'font-family', 'text-decoration', 'text-decoration-line', 'text-align', 'margin-left', 'padding-left'])
// plain words, numbers and colour functions only: no url(), no escapes
const SAFE_VALUE = /^[#%.,\s\w()'"-]*$/
const UNSAFE_VALUE = /url|expression|image|attr\s*\(|var\s*\(/i

export const safeStyle = (value) => String(value || '').split(';').flatMap((declaration) => {
  const colon = declaration.indexOf(':')
  const name = declaration.slice(0, colon).trim().toLowerCase(), text = declaration.slice(colon + 1).trim()
  return colon > 0 && STYLES.has(name) && text && SAFE_VALUE.test(text) && !UNSAFE_VALUE.test(text) ? [`${name}: ${text}`] : []
}).join('; ')

// A sanitizer bound to one window (the browser's, or a test's)
export function createNoteSanitizer(window) {
  const purify = DOMPurify(window)
  if (!purify.isSupported) throw new Error('The note sanitizer cannot run here.')
  purify.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName !== 'style') return
    data.attrValue = safeStyle(data.attrValue)
    if (!data.attrValue) data.keepAttr = false
  })
  // a link opens in its own tab and cannot reach back into the app
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName !== 'A') return
    if (node.getAttribute('href')) { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer') }
    else { node.removeAttribute('target'); node.removeAttribute('rel') }
  })
  return (html) => purify.sanitize(String(html ?? ''), { ALLOWED_TAGS, ALLOWED_ATTR, ALLOWED_URI_REGEXP: ALLOWED_URI, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false })
}

let inBrowser = null
export function sanitizeNote(html) {
  if (!inBrowser) inBrowser = createNoteSanitizer(window)
  return inBrowser(html)
}

// A saved note ready to show. Notes typed as plain text (older ones came from the master schedule panel) have no tags: their
// line breaks become <br> and an angle bracket stays an angle bracket.
const HAS_TAG = new RegExp(`</?(?:${[...ALLOWED_TAGS, 'img', 'script', 'style', 'meta', 'center', 'iframe', 'form', 'input'].join('|')})(?:\\s[^<>]*|/)?>`, 'i')
export const asNoteHtml = (content) => {
  const text = String(content ?? '')
  return HAS_TAG.test(text) ? text : text.replace(/</g, '&lt;').replace(/\r\n?|\n/g, '<br>')
}
