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
  on('http.fetch', (_$: unknown, e: any) => { net.push(e); return { value: { status: 503, ok: false, headers: {}, text: '' } } })
  return { clock, kept, opened, asked, net }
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
})
