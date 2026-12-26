import { staffRedirect } from '../packages/client/src/lib/staffRedirect'
import { activitySnapshot, countActivity } from '../packages/server/src/analytics/activity'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { isOriginAllowed, isStaffOrigin } from '../packages/server/src/config/cors'
import { httpSecurity } from '../packages/server/src/config/httpSecurity'
import { canManageAdminAccount } from '@derasarium/shared'
import { measuredWait, recordPairWait } from '../packages/server/src/analytics/waits'
import { tournamentAmount } from '../packages/client/src/admin/tournamentAmount'

let passed = 0
function check(name: string, ok: boolean) {
  assert.ok(ok, name)
  console.log('PASS ' + name)
  passed++
}

async function main() {
  for (const path of ['players', 'live/matches', 'tournaments/instances']) {
    const pathname = '/admin/' + path
    const target = staffRedirect({hostname:'staging.derasarium.com', pathname, search:'?id=record-14&token=private'})
    check('player redirect preserves only the record selector for '+path, target === 'https://admin-staging.derasarium.com'+pathname+'?id=record-14')
  }
  check('staff redirect stays on the intended deployment', staffRedirect({hostname:'derasarium.com',pathname:'/admin/games',search:'?game=prism-drop'}) === 'https://admin.derasarium.com/admin/games?game=prism-drop' &&
    staffRedirect({hostname:'admin-staging.derasarium.com',pathname:'/admin',search:''}) === null)
  const staff = 'https://admin-staging.derasarium.com',
    player = 'https://staging.derasarium.com'
  const prod = 'https://admin.derasarium.com'
  process.env.NODE_ENV = 'production'
  process.env.ALLOWED_ORIGINS = [player, staff, prod, 'https://derasarium.com'].join(',')
  process.env.APP_ENV = 'production'
  check(
    'production excludes staging access',
    isStaffOrigin(prod) && !isStaffOrigin(staff) && !isOriginAllowed(player),
  )
  process.env.APP_ENV = 'staging'
  check(
    'staging excludes production access',
    isStaffOrigin(staff) && !isStaffOrigin(prod) && !isOriginAllowed('https://derasarium.com'),
  )
  check(
    'no implicit staff access',
    !isStaffOrigin(undefined) && !isStaffOrigin(player) && !isStaffOrigin(staff + '.example.org'),
  )
  check('staff cannot use player origin', !isOriginAllowed(staff) && isOriginAllowed(player))
  const app = express()
  app.use(httpSecurity)
  app.use((_req, res) => {
    res.sendStatus(204)
  })
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('local port required')
    const get = (origin?: string, method = 'GET') =>
      fetch('http://127.0.0.1:' + address.port + '/api/ADMIN/me', {
        method,
        headers: origin ? { origin } : {},
      })
    const result = await get(staff)
    check(
      'staff routes are private and noindex',
      result.status === 204 &&
        result.headers.get('cache-control') === 'no-store' &&
        !!result.headers.get('x-robots-tag')?.includes('noindex'),
    )
    check('player read denied', (await get(player)).status === 403)
    check('originless write denied', (await get(undefined, 'POST')).status === 403)
    check('cross-environment preflight denied', (await get(prod, 'OPTIONS')).status === 403)
    check('staff preflight accepted', (await get(staff, 'OPTIONS')).status === 204)
  } finally {
    server.close()
  }
  const config = JSON.parse(readFileSync('packages/client/vercel.json', 'utf8'))
  check(
    'staff origins get noindex for any deep link',
    config.headers.some(
      (h: any) =>
        h.source === '/(.*)' &&
        h.has?.some(
          (rule: any) =>
            rule.type === 'host' &&
            new RegExp(rule.value).test(new URL(staff).hostname) &&
            new RegExp(rule.value).test(new URL(prod).hostname),
        ) &&
        h.headers.some((v: any) => v.key === 'X-Robots-Tag' && v.value.includes('noindex')),
    ),
  )
  check(
    'hierarchy protects peers and owner',
    !canManageAdminAccount('OWNER', 'OWNER') &&
      !canManageAdminAccount('SUPER_ADMIN', 'OWNER') &&
      !canManageAdminAccount('ADMIN', 'ADMIN') &&
      canManageAdminAccount('ADMIN', 'user'),
  )
  check(
    'amount display respects currency units',
    tournamentAmount(500, 'COINS') === '500 Coins' &&
      tournamentAmount(500, 'GEL').endsWith('5.00') &&
      tournamentAmount(500, 'BAD') === 'Unknown currency',
  )
  check(
    'reject entire invalid exposure batch',
    !countActivity({ impressions: ['prism-drop', 'invalid'] }) &&
      !countActivity({ impressions: ['prism-drop', 'prism-drop'] }),
  )
  check(
    'one impression per visible game',
    countActivity({ impressions: ['prism-drop'] }) &&
      activitySnapshot({ totalCount: 0, idleCount: 0, waitingCount: 0 }).games.find(
        (g) => g.gameId === 'prism-drop',
      )?.counts.home_impression === 1,
  )
  check('no inferred wait without a sample', measuredWait('prism-drop').averageWaitMs === null)
  recordPairWait('prism-drop', 900, 100, 700, undefined, 950)
  check(
    'paired seats and invalid timings',
    measuredWait('prism-drop').waitSamples === 2 && measuredWait('prism-drop').averageWaitMs === 500,
  )
  console.log(passed + ' passed, 0 failed')
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
