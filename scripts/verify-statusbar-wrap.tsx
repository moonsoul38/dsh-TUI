/**
 * Adaptive multi-line footer status fields regression (real StatusLine +
 * @xterm/headless): one row when the fields fit, two when they do not, three
 * when two still do not, and never more than three. Also pins the unchanged
 * single-row compact layout (context right-aligned) on a wide terminal and
 * the wrapping path in non-compact mode.
 *
 * Run: node --import tsx/esm scripts/verify-statusbar-wrap.tsx
 */
process.env.FORCE_COLOR = '3'
process.env.TERM_PROGRAM = 'WezTerm'
process.env.DSH_TUI_THEME = 'dark'
process.env.DSH_TUI_LANG = 'en'

const [
  { PassThrough, Writable },
  React,
  { Terminal: XTerm },
  { render, ThemeProvider },
  { StatusLine },
  { DEFAULT_STATUS_BAR },
  { settled, screenHas, viewportLines },
] = await Promise.all([
  import('node:stream'),
  import('react'),
  import('@xterm/headless'),
  import('../src/ui.js'),
  import('../src/screens/StatusLine.js'),
  import('../src/tuiDisplayPrefs.js'),
  import('./lib/term-test.mjs'),
])

let failed = 0
function check(name: string, ok: boolean, extra = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${extra ? `  (${extra})` : ''}`)
  if (!ok) failed += 1
}

class FakeStderr extends Writable {
  isTTY = true
  _write(_c: unknown, _e: BufferEncoding, cb: () => void): void { cb() }
}
class FakeStdin extends PassThrough {
  isTTY = true
  setRawMode(): this { return this }
  ref(): this { return this }
  unref(): this { return this }
}

const markerLines = ['dsh-v4', '37 t/s', 'high', 'plan mode', 'cache 82.2%', '12.3k→6.8k', '0.1200 CNY', 'main', 'proj', 'ctx 34%']

function makeChannel(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    minimalUi: false,
    provider: 'deepseek',
    model: 'dsh-v4',
    mode: { id: 'plan', plan: true },
    modeIndex: 1,
    reasoningEffort: 'high',
    tokens: { input: 12_345, output: 6_789, cacheRead: 57_000, cacheWrite: 0 },
    lastUsage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
    lastUsageAt: undefined,
    contextWindow: 100_000,
    contextOccupancy: { usedTokens: 34_000, contextWindow: 100_000, source: 'projection' },
    contextSegments: {},
    contextBarEnabled: false,
    tps: 37,
    tpsSamples: [],
    working: false,
    costReport: { currency: 'CNY', amount: 0.12, source: 'estimate' },
    gitBranch: 'main',
    cwd: '/home/user/proj',
    displayCwd: '/home/user/proj',
    sessionTitle: 'footer wrap title probe',
    agentId: 'abcdef0123456789',
    sessionRef: { sessionId: 'abcdef0123456789' },
    backgroundJobs: [],
    activityFrames: [],
    statusBar: {
      ...DEFAULT_STATUS_BAR,
      compact: true,
      contextBar: false,
      contextUsage: true,
      cache: true,
      cacheScope: 'session',
      cost: true,
      tokens: true,
      tps: true,
      gitBranch: true,
      cwd: true,
      model: true,
      thinking: true,
      mode: true,
      shortcutHint: true,
      sessionTitle: false,
      sessionId: false,
      goal: false,
      activity: false,
      trajectory: false,
      pluginFields: false,
    },
    ...overrides,
  }
}

async function renderFooter(columns: number, channel: Record<string, unknown>): Promise<{ rows: string[]; screen: string }> {
  const rows = 14
  const term = new XTerm({ cols: columns, rows, scrollback: 50, allowProposedApi: true })
  const stdout = new Writable({
    write(chunk, _e, cb) { term.write(String(chunk), cb) },
  }) as unknown as NodeJS.WriteStream & { columns: number; rows: number; isTTY: boolean }
  stdout.columns = columns
  stdout.rows = rows
  stdout.isTTY = true
  const instance = await render(
    React.createElement(ThemeProvider, { theme: 'dark' }, React.createElement(StatusLine, { channel: channel as never })),
    {
      stdout,
      stdin: new FakeStdin() as never,
      stderr: new FakeStderr() as never,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )
  await settled(() => screenHas(term, '? for shortcuts'))
  const lines = viewportLines(term, rows)
  instance.unmount()
  term.dispose()
  let last = -1
  lines.forEach((line, index) => { if (line !== '') last = index })
  const visible = lines.slice(0, last + 1)
  return { rows: visible, screen: visible.join('\n') }
}

function footerLayout(columns: number, out: { rows: string[]; screen: string }): {
  fieldRows: number
  hintIndex: number
  allMarkers: boolean
  rightEdgeOk: boolean
} {
  const hintIndex = out.rows.findIndex(line => /^\s*\? for shortcuts/.test(line))
  const firstField = out.rows.findIndex(line => markerLines.some(marker => line.includes(marker)))
  const fieldRows = hintIndex >= 0 && firstField >= 0 ? hintIndex - firstField : -1
  const allMarkers = markerLines.every(marker => out.screen.includes(marker))
  const ctxLine = out.rows.find(line => line.includes('ctx 34%'))
  const rightEdgeOk = ctxLine !== undefined && ctxLine.replace(/\s+$/u, '').length >= columns - 1
  return { fieldRows, hintIndex, allMarkers, rightEdgeOk }
}

// Wide terminal: every field fits on the unchanged single row, with ctx
// pinned to the right edge.
{
  const out = await renderFooter(150, makeChannel())
  const layout = footerLayout(150, out)
  check('wide compact footer stays one field row', layout.fieldRows === 1, JSON.stringify(layout))
  check('wide compact footer shows every field', layout.allMarkers, out.screen)
  check('wide compact footer keeps ctx right-aligned', layout.rightEdgeOk, out.screen)
}

// Medium width: the same fields need two rows.
{
  const out = await renderFooter(68, makeChannel())
  const layout = footerLayout(68, out)
  check('medium compact footer wraps to two field rows', layout.fieldRows === 2, JSON.stringify(layout))
  check('two-row footer keeps every field visible', layout.allMarkers, out.screen)
}

// Phone width: two rows are not enough, three rows are used and every field
// still fits.
{
  const out = await renderFooter(44, makeChannel())
  const layout = footerLayout(44, out)
  check('narrow compact footer wraps to three field rows', layout.fieldRows === 3, JSON.stringify(layout))
  check('three-row footer keeps every field visible', layout.allMarkers, out.screen)
}

// Too many fields for three rows: the footer stops at three field rows and
// clips the tail instead of growing further.
{
  const out = await renderFooter(44, makeChannel({
    statusBar: {
      ...(makeChannel().statusBar as Record<string, unknown>),
      sessionTitle: true,
      sessionId: true,
    },
  }))
  const layout = footerLayout(44, out)
  check('overflow footer never exceeds three field rows', layout.fieldRows === 3, JSON.stringify(layout))
  check('overflow footer keeps the hint directly below the fields', layout.hintIndex === layout.fieldRows, JSON.stringify(layout))
  check('overflow footer marks clipped fields with an ellipsis or keeps the visible prefix', out.screen.includes('dsh-v4'), out.screen)
}

// Non-compact mode also wraps when its left/right groups no longer fit.
{
  const out = await renderFooter(72, makeChannel({
    statusBar: {
      ...(makeChannel().statusBar as Record<string, unknown>),
      compact: false,
    },
  }))
  const layout = footerLayout(72, out)
  check('non-compact footer wraps to two field rows', layout.fieldRows === 2, JSON.stringify(layout))
  const nonCompactMarkers = [
    'dsh-v4', '37 t/s', 'high', 'plan mode', 'cache 82.2%',
    '12.3k→6.8k', '0.1200 CNY', 'main', '/home/user/proj', 'ctx 34k/100k (34%)',
  ]
  check('non-compact wrapped footer shows every field', nonCompactMarkers.every(marker => out.screen.includes(marker)), out.screen)
}

console.log(failed === 0 ? '\nall statusbar wrap checks passed' : `\n${failed} statusbar wrap check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
