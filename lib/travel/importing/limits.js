// What can be imported. 4 MB because the hosting platform refuses larger uploads to a server route (about 4.5 MB).
export const MAX_BYTES = 4 * 1024 * 1024
export const MAX_TEXT = 60000
export const MAX_FILES = 10 // in one batch
export const FILE_TYPES = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'text/plain': 'txt' }
export const ACCEPT = '.pdf,.png,.jpg,.jpeg,.txt'
const BY_EXTENSION = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', txt: 'text/plain' }

// The type we treat a file as, from its declared type or its name. null = not supported.
export function fileType(file) {
  if (FILE_TYPES[file?.type]) return file.type
  if (file?.type) return null
  return BY_EXTENSION[String(file?.name || '').split('.').pop().toLowerCase()] || null
}
export function fileProblem(file) {
  if (!fileType(file)) return 'That file type is not supported. Use a PDF, PNG, JPG or TXT file.'
  if (!file.size) return 'That file is empty.'
  if (file.size > MAX_BYTES) return 'That file is larger than 4 MB. Save a smaller copy, or paste the text instead.'
  return null
}
// The first bytes must agree with the claimed type
export function looksLike(type, bytes) {
  const head = (...b) => b.every((v, i) => bytes[i] === v)
  if (type === 'application/pdf') return head(0x25, 0x50, 0x44, 0x46)
  if (type === 'image/png') return head(0x89, 0x50, 0x4e, 0x47)
  if (type === 'image/jpeg') return head(0xff, 0xd8, 0xff)
  return true
}
