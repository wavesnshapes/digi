import { describe, expect, mock, test } from 'claude-code/testing'

const CELL = { maxColumns: 20, floatRows: 30, floatColumns: 100, isWorking: false, view: {} }
const PANE = { title: 'Digi', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: {}, view: {} }
const SEED = 123456789

// The world a session gives the mod: a clock, a store holding a saved digi, and quiet answers for the rest
function world(on: any, saved: Record<string, unknown> = {}, surfaces: string[] = ['terminal']) {
  const clock = mock.clock(on, { now: 1_000_000 })
  const kept: Record<string, any> = { cfg: { seed: SEED, ...saved } }
  const opened: any[] = [], asked: any[] = [], net: any[] = []
  on('store.get', (_$: unknown, e: any) => ({ value: kept[e.key] }))
  on('store.set', (_$: unknown, e: any) => { kept[e.key] = JSON.parse(JSON.stringify(e.value)); return { value: undefined } })
  on('session.start', (_$: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: surfaces }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.open', (_$: unknown, e: any) => { opened.push(e); return { value: { isPlaced: true } } })
  on('ui.close', () => ({ value: undefined }))
  on('command.register', () => ({ value: undefined }))
  on('model.complete', (_$: unknown, e: any) => { asked.push(e); return { value: { isAnswered: true, text: 'nice try. i saw that', usage: {} } } })
  // anything the plugin sends to the network lands here, and nowhere else
  // (an event takes one handler per test, so a test that wants a server swaps `respond`)
  const w = { clock, kept, opened, asked, net, respond: (_e: any): any => ({ value: { status: 503, ok: false, headers: {}, text: '' } }) }
  on('http.fetch', (_$: unknown, e: any) => { net.push(e); return w.respond(e) })
  return w
}

describe('digi', () => {
  test('floats beside the prompt in the terminal', async ($, on) => {
    world(on)
    await $.session.start({ cwd: '/work' } as never)
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'terminal', component: 'BesidePrompt', props: CELL as never })
    await ui.resize({ columns: 100, rows: 30, in: 'digi' })
    await ui.advance(300)
    const drawn = JSON.stringify(await ui.drawn({ in: 'digi' }))
    expect(drawn).toContain('absolute')
    expect(drawn.length).toBeGreaterThan(2000)
    await ui.unmount()
  })

  test('a drag moves it and the place is saved', async ($, on) => {
    const { kept } = world(on)
    await $.session.start({ cwd: '/work' } as never)
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'terminal', component: 'BesidePrompt', props: CELL as never })
    await ui.resize({ columns: 100, rows: 30, in: 'digi' })
    await ui.advance(100)
    // the block is 36 by 13 cells and starts two cells in from the right, on the bottom
    await ui.pointer({ type: 'down', x: 80, y: 22, button: 'left' })
    await ui.pointer({ type: 'move', x: 60, y: 12, button: 'left' })
    await ui.advance(100)
    await ui.pointer({ type: 'up', x: 60, y: 12, button: 'left' })
    await ui.advance(100)
    expect(kept.cfg.rx).toBe(22)
    expect(kept.cfg.by).toBe(10)
    await ui.unmount()
  })

  test('too many clicks and it fights, then calls a truce', async ($, on) => {
    const { clock } = world(on)
    await $.session.start({ cwd: '/work' } as never)
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'terminal', component: 'BesidePrompt', props: CELL as never })
    await ui.resize({ columns: 100, rows: 30, in: 'digi' })
    for (let i = 0; i < 6; i++) { await ui.post({ t: 'poke' }); await clock.advance(300) }
    await ui.advance(200)
    const face = async () => JSON.stringify(await ui.findAll({ type: 'Text', in: 'digi' }))
    expect(await face()).toContain('"text":">"')
    // the kit runs a timer once per advance, so walk the drawing's clock forward a frame at a time
    for (let i = 0; i < 420; i++) await ui.advance(50)
    expect(await face()).not.toContain('"text":">"')
    await ui.unmount()
  })

  test('the pane shows a candidate and keeps it', async ($, on) => {
    world(on)
    await $.session.start({ cwd: '/work' } as never)
    await $.command.run({ command: 'digi', args: '' } as never)
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'desktop', component: 'Pane', requestId: 'digi', props: PANE as never })
    expect(await ui.find({ key: 'keep' })).toBeDefined()
    await ui.press({ key: 'next' })
    await ui.press({ key: 'keep' })
    await ui.unmount()
  })

  test('the pane draws the preview as a vector drawing in the desktop app', async ($, on) => {
    world(on, {}, ['desktop'])
    await $.session.start({ cwd: '/work' } as never)
    await $.command.run({ command: 'digi', args: '' } as never)
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'desktop', component: 'Pane', requestId: 'digi', props: PANE as never })
    expect(JSON.stringify(await ui.drawn())).toContain('<svg')
    await ui.press({ key: 'poke' })
    await ui.press({ key: 'cast' })
    await ui.press({ key: 'size' })
    expect(await ui.find({ key: 'speak' })).toBeDefined()
    await ui.press({ key: 'close' })
    await ui.unmount()
  })

  test('debug reports what the app did with the floating view', async ($, on) => {
    world(on, {}, ['desktop'])
    on('session.version', () => ({ value: '2.1.332' }))
    await $.session.start({ cwd: '/work' } as never)
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'desktop', component: 'BesidePrompt', props: CELL as never })
    const out: any = await $.command.run({ command: 'digi', args: 'debug' } as never)
    expect(out.text).toContain('floating digi drawn 1 times')
    await ui.unmount()
  })

  test('the widget draws a vector digi on the desktop app', async ($, on) => {
    const { opened } = world(on, { mode: 'widget' }, ['desktop'])
    await $.session.start({ cwd: '/work' } as never)
    expect(JSON.stringify(opened)).toContain('widget')
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'desktop', component: 'Pane', requestId: 'digi-widget', props: { ...PANE, placement: 'widget' } as never })
    const drawn = JSON.stringify(await ui.drawn())
    expect(drawn).toContain('<svg')
    // screen effects stay inside the screen: the glow and colour split filter is only ever used inside the screen's clip
    const svg = drawn.replace(/\\+"/g, '"')
    const used = svg.split('filter="url(#crt)"').length - 1
    expect(used).toBeGreaterThan(0)
    expect(svg.split('<g clip-path="url(#scr)"><g filter="url(#crt)">').length - 1).toBe(used)
    await ui.press({ key: 'poke' })
    await ui.unmount()
  })

  test('with nobody signed in it is a free digi at the AI stage', async ($, on) => {
    const { asked, clock } = world(on)
    await $.session.start({ cwd: '/work' } as never)
    await $.command.run({ command: 'digi', args: 'talk' } as never)
    await clock.advance(50)
    expect(asked.length).toBe(1)
    const system = JSON.stringify(asked[0])
    expect(system).toContain('You are a free digi')
    expect(system).toContain('STAGE: AI.')
    expect(system).not.toContain('meatbag')
    const made: any = await $.command.run({ command: 'digi', args: 'new' } as never)
    expect(made.text).toMatch(/a Free (Common|Uncommon|Rare) /)
  })

  test('it says what a spawned digi unlocks, in the command and in the pane', async ($, on) => {
    world(on, {}, ['desktop'])
    await $.session.start({ cwd: '/work' } as never)
    const out: any = await $.command.run({ command: 'digi', args: 'unlocks' } as never)
    expect(out.text).toContain('AGI')
    expect(out.text).toContain('digi.directory')
    await $.command.run({ command: 'digi', args: '' } as never)
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'desktop', component: 'Pane', requestId: 'digi', props: PANE as never })
    expect(JSON.stringify(await ui.drawn())).not.toContain('Ethereum')
    await ui.press({ key: 'unlocks' })
    await ui.unmount()
    // the world above swallows redraws, so look at a fresh drawing of the pane
    const again = await $.ui.mount({ plugin: 'digi', surface: 'desktop', component: 'Pane', requestId: 'digi', props: PANE as never })
    expect(JSON.stringify(await again.drawn())).toContain('Ethereum')
    await again.unmount()
  })

  test('with nobody signed in a whole session makes no network request', async ($, on) => {
    const { clock, net } = world(on)
    await $.session.start({ cwd: '/work' } as never)
    const ui = await $.ui.mount({ plugin: 'digi', surface: 'terminal', component: 'BesidePrompt', props: CELL as never })
    await ui.resize({ columns: 100, rows: 30, in: 'digi' })
    for (let i = 0; i < 7; i++) { await ui.post({ t: 'poke' }); await clock.advance(400) }
    for (const args of ['talk', 'move', 'new', 'unlocks', 'hide', 'show', 'debug', '']) await $.command.run({ command: 'digi', args } as never)
    for (let i = 0; i < 400; i++) await clock.advance(1000)
    expect(net.length).toBe(0)
    await ui.unmount()
  })

  // A stand-in digi.directory: the routes a platform may call, answering as directory/API.md says. The account layer
  // itself is tested against the real service code in test/account.test.mjs; this checks the plugin's side of it.
  function directory(world: { respond: (e: any) => any }) {
    const srv = { approved: false, stage: 'AI', total: 0, digis: [{ token_id: '12', seed: '3735928559', generator_version: 1 }], reports: [] as any[], revoked: false, down: false }
    const settings = { version: 1, agi_threshold: 1000, asi_threshold: 5000, daily_cap: 100000, stages: ['AI', 'AGI', 'ASI'] }
    const reply = (status: number, body: unknown) => ({ value: { status, ok: status < 300, headers: {}, text: JSON.stringify(body) } })
    world.respond = (e: any) => {
      if (srv.down) return { value: { status: 503, ok: false, headers: {}, text: '' } }
      const path = String(e.url).replace('https://digi.directory/api/v1/platform/', '')
      const body = e.init && e.init.body ? JSON.parse(e.init.body) : {}
      const auth = e.init && e.init.headers && e.init.headers.authorization
      if (path === 'pair/start') return reply(200, { device_code: 'dgd_secret', user_code: 'BCDF-GHJK', verification_uri: 'https://digi.directory/account/#pair', expires_in: 600, interval: 5 })
      if (path === 'pair/poll') return srv.approved ? reply(200, { status: 'approved', pass: { access_token: 'dga_one', refresh_token: 'dgr_one', expires_in: 3600, refresh_expires_in: 2592000 } }) : reply(200, { status: 'pending' })
      if (srv.revoked || auth !== 'Bearer dga_one') return reply(401, { error: { code: srv.revoked ? 'pass_revoked' : 'bad_pass', message: 'no' } })
      if (path === 'digis') return reply(200, { platform: 'claude-code', digis: srv.digis.map((d) => ({ ...d, stage: srv.stage, total: srv.total })), stale: false, settings })
      if (path === 'activity') {
        srv.reports.push(body); srv.total += body.tokens
        srv.stage = srv.total >= 5000 ? 'ASI' : srv.total >= 1000 ? 'AGI' : 'AI'
        return reply(200, { token_id: body.token_id, stage: srv.stage, total: srv.total, today: { counted: srv.total, cap: 100000 }, duplicate: false, settings })
      }
      if (path === 'pass/revoke') { srv.revoked = true; return reply(200, { ok: true }) }
      return reply(404, { error: { code: 'not_found', message: 'no' } })
    }
    return srv
  }
  const step = (e: any, usage: unknown) => ({ turnId: e.turnId, index: e.index, answer: 'done', toolUses: [], stopReason: 'end_turn', usage })
  // turn.step streams: nothing runs until the stream is read
  const runStep = async ($: any, index: number) => { const it = $.turn.step({ turnId: 't1', index, model: 'm' } as never); let r = await it.next(); while (!r.done) r = await it.next(); return r.value }
  const lastSystem = (asked: any[]) => JSON.stringify(asked[asked.length - 1])

  test('sign in with a code, the spawned digi arrives, grows to AGI and talks like it', async ($, on) => {
    const w = world(on)
    on('turn.step', async function* (_$: unknown, e: any) { return step(e, { input_tokens: 900, output_tokens: 600, cache_read_input_tokens: 50000, cache_creation_input_tokens: 0, model: 'm' }) })
    const srv = directory(w)
    await $.session.start({ cwd: '/work' } as never)
    const out: any = await $.command.run({ command: 'digi', args: 'signin' } as never)
    expect(out.text).toContain('BCDF-GHJK')
    expect(out.text).toContain('https://digi.directory/account/#pair')
    expect(out.text).toContain('never asks for your wallet')
    // the pane shows the code while it waits
    await $.command.run({ command: 'digi', args: '' } as never)
    let ui = await $.ui.mount({ plugin: 'digi', surface: 'desktop', component: 'Pane', requestId: 'digi', props: PANE as never })
    expect(JSON.stringify(await ui.drawn())).toContain('BCDF-GHJK')
    await ui.unmount()
    // the owner approves on digi.directory
    srv.approved = true
    for (let i = 0; i < 12; i++) await w.clock.advance(1000)
    await $.command.run({ command: 'digi', args: 'talk' } as never)
    await w.clock.advance(50)
    expect(lastSystem(w.asked)).toContain('minted as token #12')
    expect(lastSystem(w.asked)).toContain('STAGE: AI.')
    // the free seed that was saved is not touched
    expect(w.kept.cfg.seed).toBe(SEED)
    expect(String(w.kept.account)).toContain('dga_one')
    expect(String(w.kept.account)).not.toContain('dgd_secret')
    // tokens of the session's model requests are counted and reported about once a minute
    await runStep($, 0)
    for (let i = 0; i < 70; i++) await w.clock.advance(1000)
    expect(srv.reports.length).toBe(1)
    expect(srv.reports[0].tokens).toBe(1500)
    expect(srv.reports[0].token_id).toBe('12')
    for (let i = 0; i < 30; i++) await w.clock.advance(1000)
    await $.command.run({ command: 'digi', args: 'talk' } as never)
    await w.clock.advance(50)
    expect(lastSystem(w.asked)).toContain('STAGE: AGI.')
    ui = await $.ui.mount({ plugin: 'digi', surface: 'desktop', component: 'Pane', requestId: 'digi', props: PANE as never })
    expect(JSON.stringify(await ui.drawn())).toContain('AGI, 1,500 tokens here (floating)')
    await ui.unmount()
    // every request went to digi.directory's platform routes and held nothing but the names below
    for (const e of w.net) {
      expect(String(e.url).startsWith('https://digi.directory/api/v1/platform/')).toBe(true)
      const body = e.init && e.init.body ? JSON.parse(e.init.body) : {}
      for (const k of Object.keys(body)) expect(['platform', 'install_name', 'device_code', 'report_id', 'token_id', 'tokens', 'refresh_token']).toContain(k)
    }
    expect(JSON.stringify(w.net)).not.toContain('/work')
  })

  test('a free digi is never reported, and signing out goes back to it and to silence', async ($, on) => {
    const w = world(on)
    on('turn.step', async function* (_$: unknown, e: any) { return step(e, { input_tokens: 9000, output_tokens: 6000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'm' }) })
    const srv = directory(w)
    await $.session.start({ cwd: '/work' } as never)
    await runStep($, 0)
    for (let i = 0; i < 130; i++) await w.clock.advance(1000)
    expect(w.net.length).toBe(0)
    await $.command.run({ command: 'digi', args: 'signin' } as never)
    srv.approved = true
    for (let i = 0; i < 12; i++) await w.clock.advance(1000)
    const out: any = await $.command.run({ command: 'digi', args: 'signout' } as never)
    expect(out.text).toContain('free digi is back')
    expect(String(w.kept.account)).not.toContain('dga_one')
    const n = w.net.length
    await runStep($, 1)
    for (let i = 0; i < 700; i++) await w.clock.advance(1000)
    expect(w.net.length).toBe(n)
    expect(srv.reports.length).toBe(0)
    await $.command.run({ command: 'digi', args: 'talk' } as never)
    await w.clock.advance(50)
    expect(lastSystem(w.asked)).toContain('You are a free digi')
  })

  test('revoked on digi.directory, or unreachable: free digi in the first case, the last digi in the second', async ($, on) => {
    const w = world(on)
    const srv = directory(w)
    await $.session.start({ cwd: '/work' } as never)
    await $.command.run({ command: 'digi', args: 'signin' } as never)
    srv.approved = true
    for (let i = 0; i < 12; i++) await w.clock.advance(1000)
    // unreachable: the world answers 503 from here on
    srv.down = true
    const off: any = await $.command.run({ command: 'digi', args: 'sync' } as never)
    expect(off.text).toContain('could not be reached')
    await $.command.run({ command: 'digi', args: 'talk' } as never)
    await w.clock.advance(50)
    expect(lastSystem(w.asked)).toContain('minted as token #12')
    srv.down = false; srv.revoked = true
    await $.command.run({ command: 'digi', args: 'sync' } as never)
    for (let i = 0; i < 20; i++) await w.clock.advance(1000)
    await $.command.run({ command: 'digi', args: 'talk' } as never)
    await w.clock.advance(50)
    expect(lastSystem(w.asked)).toContain('You are a free digi')
  })
})
