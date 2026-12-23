// Run from the repository root with node scripts/generate-brand-assets.mjs.
// The UI and all exported sizes share the same 32-unit vector master.
import { createCanvas, GlobalFonts, loadImage, Path2D } from '@napi-rs/canvas'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import facets from '../packages/client/src/components/brand-mark.json' with { type: 'json' }

const publicDir = new URL('../packages/client/public/', import.meta.url)
const save = (file, data) => writeFileSync(new URL(file, publicDir), data)
const bg = '#070a10'
const paths = facets.map(({ d, fill }) => '<path fill="' + fill + '" d="' + d + '"/>').join('\n  ')
save('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 36 36">\n  <rect x="-2" y="-2" width="36" height="36" rx="7" fill="' + bg + '"/>\n  ' + paths + '\n</svg>\n')

function mark(ctx, x, y, size) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 32, size / 32)
  for (const { d, fill } of facets) {
    ctx.fillStyle = fill
    ctx.fill(new Path2D(d))
  }
  ctx.restore()
}

for (const [size, name] of [[16,'favicon-16x16'], [32,'favicon-32x32'], [180,'apple-touch-icon'], [192,'icon-192'], [512,'icon-512']]) {
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, size, size)
  // Keep the entire silhouette within the maskable icon safe circle.
  const inset = size < 100 ? size / 18 : size * .21
  mark(ctx, inset, inset, size - inset * 2)
  save(name + '.png', canvas.toBuffer('image/png'))
}

const resolve = createRequire(new URL('../packages/client/package.json', import.meta.url)).resolve
if (!GlobalFonts.registerFromPath(resolve('@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2'), 'Brand')) {
  throw new Error('Missing display font')
}
const card = createCanvas(1200, 630)
const ctx = card.getContext('2d')
const rivals = await loadImage(fileURLToPath(new URL('covers/rivals.webp', publicDir)))
const width = rivals.width * 630 / rivals.height
ctx.drawImage(rivals, 1320 - width, 0, width, 630)
const shade = ctx.createLinearGradient(0, 0, 1060, 0)
shade.addColorStop(0, bg)
shade.addColorStop(.38, 'rgba(7,10,16,.96)')
shade.addColorStop(.75, 'rgba(7,10,16,.56)')
shade.addColorStop(1, 'rgba(7,10,16,0)')
ctx.fillStyle = shade
ctx.fillRect(0, 0, 1200, 630)
mark(ctx, 74, 94, 64)
ctx.fillStyle = '#f3f6fc'
ctx.font = '700 48px Brand'
ctx.fillText('Derasarium', 154, 142)
ctx.font = '700 78px Brand'
ctx.fillText('Play solo.', 72, 307)
ctx.fillStyle = '#34d399'
ctx.fillText('Challenge friends.', 72, 396)
ctx.fillStyle = '#cbd5e1'
ctx.font = '500 30px Brand'
ctx.fillText('derasarium.com', 76, 531)
save('og-image.png', card.toBuffer('image/png'))
