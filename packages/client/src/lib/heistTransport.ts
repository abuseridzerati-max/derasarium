import { MEMORY_HEIST_AUTHORITY_VERSION } from '@derasarium/shared'

export const heistVersion = globalThis.crypto?.subtle ? MEMORY_HEIST_AUTHORITY_VERSION : undefined

const bytes = (encoded: string) => Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0))

// The 12-byte IV precedes the ciphertext and its 16-byte GCM tag.
// Only the server's start signal supplies this shutter's key.
export async function openHeistFrame(image: string, frameKey: string) {
  const key = await crypto.subtle.importKey('raw', bytes(frameKey), 'AES-GCM', false, ['decrypt'])
  const packet = bytes(image)
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: packet.subarray(0, 12) }, key, packet.subarray(12))
  const length = new DataView(data).getUint32(0)
  const jpeg = new Uint8Array(data, 4, length)
  let binary = ''
  for (let i = 0; i < jpeg.length; i += 8192) binary += String.fromCharCode(...jpeg.subarray(i, i + 8192))
  return 'data:image/jpeg;base64,' + btoa(binary)
}
