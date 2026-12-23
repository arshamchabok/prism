import { IMAGE_LIMIT } from '../../shared/personas.js'

// Bigger than any phone photo. It is made much smaller here before it is sent.
const FILE_LIMIT = 30 * 1024 * 1024
const PIXEL_LIMIT = 64_000_000

// What to put behind a see-through image. A white logo on white would be sent as
// an empty picture, so light artwork goes on a dark backdrop.
function backdrop(bitmap) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const context = canvas.getContext('2d')
  context.drawImage(bitmap, 0, 0, 64, 64)
  const { data } = context.getImageData(0, 0, 64, 64)
  let clear = 0
  let light = 0
  let weight = 0
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255
    if (alpha < 0.95) clear++
    light += (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) * alpha
    weight += alpha
  }
  return clear > 40 && weight > 0 && light / weight > 190 ? '#1b1a24' : '#ffffff'
}

export async function prepareImage(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error(/hei[cf]$/i.test(file.type || file.name) ? 'This is an iPhone HEIC photo, which browsers cannot read. Save it as a JPEG, or use a screenshot of it.' : 'Choose a JPEG, PNG, or WebP photo.')
  }
  if (!file.size || file.size > FILE_LIMIT) throw new Error('Choose a photo under 30 MB.')
  let bitmap
  try { bitmap = await createImageBitmap(file) }
  catch { throw new Error('This image could not be read. Try a different file.') }
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > PIXEL_LIMIT) throw new Error('This image has too many pixels. Please resize it first.')
    const ratio = Math.min(1, 1568 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Your browser could not prepare the image.')
    context.fillStyle = file.type === 'image/jpeg' ? '#ffffff' : backdrop(bitmap)
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    // Re-encoding pixels drops EXIF, location data, and the original file name.
    const previewUrl = canvas.toDataURL('image/jpeg', 0.9)
    const base64 = previewUrl.split(',')[1]
    if (!base64 || base64.length > Math.ceil(IMAGE_LIMIT / 3) * 4) throw new Error('The prepared image is too large. Try a smaller file.')
    return { base64, mediaType: 'image/jpeg', name: file.name, previewUrl }
  } finally { bitmap.close() }
}
