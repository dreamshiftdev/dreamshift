import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fromServiceUser, listenerUids, ownListener, systemdFd, systemdFds } from '../lib/loopowner.mjs'

// /proc/net/tcp as Linux writes it: 127.0.0.1:7391 listening (0A), and one accepted connection 127.0.0.1:40000 → :7391.
const head = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n'
const row = (local, rem, st, uid, inode) => `   0: ${local} ${rem} ${st} 00000000:00000000 00:00000000 00000000 ${uid} 0 ${inode} 1 0 100 0 0 10 0\n`
const tcp = (owner, peer) => head + row('0100007F:1CDF', '00000000:0000', '0A', owner, 11) + row('0100007F:9C40', '0100007F:1CDF', '01', peer, 12)

test('a key goes only to a port that root (systemd) or the expected user holds, never to another user who took it', () => {
  assert.deepEqual([...listenerUids([tcp(1001, 1001)], 7391)], [1001])
  const o = { platform: 'linux', uid: 1001 }
  assert.equal(ownListener(7391, { ...o, texts: [tcp(0, 1)] }), true, "systemd's socket")
  assert.equal(ownListener(7391, { ...o, texts: [tcp(1001, 1)] }), true, 'this user')
  assert.equal(ownListener(7391, { ...o, texts: [tcp(1002, 1)] }), false, 'another person took the port during a restart')
  assert.equal(ownListener(7391, { ...o, allow: [1002], texts: [tcp(1002, 1)] }), true, 'the person the service calls')
  assert.equal(ownListener(7392, { ...o, texts: [tcp(0, 1)] }), true, 'nothing listens: the call finds no one')
  // Approvals: on a shared server only the service's user (taskdesk, uid 998) counts, never the person's own agents.
  const sock = { remoteAddress: '127.0.0.1', remotePort: 40000, localAddress: '127.0.0.1', localPort: 7391 }
  const svc = { user: 'taskdesk', platform: 'linux', uid: 1001, passwd: 'taskdesk:x:998:998::/home/taskdesk:/bin/bash\n' }
  assert.equal(fromServiceUser(sock, { ...svc, texts: [tcp(0, 998)] }), true)
  assert.equal(fromServiceUser(sock, { ...svc, texts: [tcp(0, 1001)] }), false)
  assert.equal(systemdFd({ LISTEN_PID: '7', LISTEN_FDS: '1' }, 7), 3)
  assert.equal(systemdFd({ LISTEN_PID: '7', LISTEN_FDS: '1' }, 8), null)
})

test('systemd sockets by name: the web port and the phone port of one service, each taken by its own name', () => {
  const two = () => ({ LISTEN_PID: '7', LISTEN_FDS: '2', LISTEN_FDNAMES: 'phone:taskdesk.socket' })
  assert.deepEqual(systemdFds(two(), 7), { phone: 3, 'taskdesk.socket': 4 })
  assert.equal(systemdFd(two(), 7, 'phone'), 3)
  assert.equal(systemdFd(two(), 7, 'taskdesk.socket'), 4)
  assert.equal(systemdFd(two(), 7, 'other'), null)
  assert.equal(systemdFd(two(), 7), 3, 'without a name the first one, as a gateway takes its only socket')
  assert.deepEqual(systemdFds(two(), 8), {}, 'meant for another process')
  assert.deepEqual(systemdFds({ LISTEN_PID: '7', LISTEN_FDS: '1' }, 7), { unknown: 3 }, 'no names: systemd calls it unknown')
  // The variables go at the first read, so the processes this one starts never take the sockets for their own.
  const env = two()
  systemdFds(env, 7)
  assert.deepEqual(env, {})
})
