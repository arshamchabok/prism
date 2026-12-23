// A whole result packed into a link, so it can be shared with no server and no
// database: JSON, deflate-raw, base64url, behind a version prefix.
//
// Anyone can craft one of these, so decoding treats it as hostile input: both
// the text and what it inflates to are capped, and the profiles go through the
// same validator as a reply from the API.

import { BASIS_LIMIT, FIELDS, TEXT_LIMIT, validatePersonas } from '../../shared/personas.js'

const PREFIX = '1.'
// Roomy for three real profiles (a sample encodes to about 2,500 characters).
export const MAX_ENCODED = 16000
export const MAX_DECODED = 64 * 1024

const UNREADABLE = 'This share link is damaged or incomplete. Ask for it to be copied again.'
const TOO_LARGE = 'This share link is too large to open.'

async function pipe(bytes, transform, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader()
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    // Checked while reading, so a zip bomb stops here instead of filling memory.
    if (size > limit) { await reader.cancel(); throw new RangeError() }
    chunks.push(value)
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength }
  return result
}

function toBase64Url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text) {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}

function clean({ kind, description, basis = '', personas }) {
  if (typeof kind !== 'string' || !Object.hasOwn(FIELDS, kind)) throw new Error('This share link is for a tool Prism does not have.')
  if (typeof description !== 'string' || description.length > TEXT_LIMIT || typeof basis !== 'string' || basis.length > BASIS_LIMIT) throw new Error(UNREADABLE)
  let valid
  try { valid = validatePersonas(personas, kind) } catch { throw new Error('The profiles in this share link are incomplete or invalid.') }
  return { kind, description, ...(basis ? { basis } : {}), personas: valid }
}

export async function encodeShare(result) {
  if (!globalThis.CompressionStream) throw new Error('This browser cannot create share links. Update it and try again.')
  // An over-long description is cut rather than losing the whole link.
  const data = clean({ ...result, description: String(result.description ?? '').slice(0, TEXT_LIMIT) })
  const json = new TextEncoder().encode(JSON.stringify(data))
  if (json.byteLength > MAX_DECODED) throw new Error('These profiles are too large to share as a link.')
  const encoded = PREFIX + toBase64Url(await pipe(json, new CompressionStream('deflate-raw'), MAX_DECODED))
  if (encoded.length > MAX_ENCODED) throw new Error('These profiles are too large to share as a link.')
  return encoded
}

export async function decodeShare(text) {
  if (typeof text !== 'string' || !text) throw new Error(UNREADABLE)
  if (text.length > MAX_ENCODED) throw new Error(TOO_LARGE)
  if (!text.startsWith(PREFIX)) throw new Error('This share link was made by a different version of Prism.')
  if (!globalThis.DecompressionStream) throw new Error('This browser cannot open share links. Update it and try again.')
  const body = text.slice(PREFIX.length)
  if (!/^[A-Za-z0-9_-]+$/.test(body)) throw new Error(UNREADABLE)
  let data
  try {
    const bytes = await pipe(fromBase64Url(body), new DecompressionStream('deflate-raw'), MAX_DECODED)
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch (error) {
    throw new Error(error instanceof RangeError ? TOO_LARGE : UNREADABLE)
  }
  if (!data || typeof data !== 'object') throw new Error(UNREADABLE)
  return clean(data)
}
