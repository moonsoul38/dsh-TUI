#!/usr/bin/env node
/**
 * `/vim` mobile input regression (compiled lib): INSERT-mode Enter and
 * unbracketed CR/LF paste stay newlines, slash commands switch to COMMAND,
 * unknown slash paths fall back to INSERT, and Esc/NORMAL keep command
 * execution reachable. Mounts the REAL Chat render + useInput pipeline
 * (xterm headless).
 *
 * Run after build: `node scripts/verify-vim-mobile-input.mjs`
 */
import './lib/fake-home.mjs' // must stay first: DATA_DIR resolves at import time
import { Writable, PassThrough } from 'node:stream'
import React from 'react'
import xtermHeadless from '@xterm/headless'
const { Terminal: XTerm } = xtermHeadless
import { render } from '../lib/types/ui.js'
import { Chat } from '../lib/types/screens/Chat.js'
import { setLang } from '../lib/types/i18n.js'
import { settle, settled, sleep, viewportLines } from './lib/term-test.mjs'

let failed = 0
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${extra ? `  (${extra})` : ''}`)
  if (!ok) failed += 1
}

const term = new XTerm({ cols: 110, rows: 34, scrollback: 100, allowProposedApi: true })

function makeStreams() {
  const stdout = new Writable({ write(chunk, _enc, cb) { term.write(String(chunk), cb) } })
  stdout.columns = 110
  stdout.rows = 34
  stdout.isTTY = true
  const stderr = new Writable({ write(_c, _e, cb) { cb() } })
  stderr.isTTY = true
  const stdin = new PassThrough()
  stdin.isTTY = true
  stdin.setRawMode = () => stdin
  stdin.setEncoding = () => stdin
  stdin.ref = () => stdin
  stdin.unref = () => stdin
  return { stdout, stderr, stdin }
}

const listenerSet = new Set()
const notifications = []
const rows = []
const submitted = []
const steered = []
const mockCommands = [
  { name: 'vim', description: 'Turn Vim keybindings on or off' },
  { name: 'settings', description: 'View and edit plugin settings' },
  { name: 'status', description: 'Show session status' },
]
const commandCompletions = input => {
  if (typeof input !== 'string' || !input.startsWith('/') || /[\r\n]/u.test(input)) return []
  const body = input.slice(1)
  if (/[\t ]/u.test(body)) return []
  return mockCommands
    .filter(command => command.name.startsWith(body))
    .map(command => ({ ...command, commandLine: `/${command.name}` }))
}
const channel = {
  version: 0,
  rows,
  status: 'idle',
  sessionTitle: 'mobiletest',
  agentId: 'mobiletest',
  model: 'deepseek-v4-flash',
  provider: 'deepseek',
  tokens: { input: 0, output: 0 },
  cwd: '/tmp',
  displayCwd: '/tmp',
  gitBranch: 'main',
  working: false,
  spinnerMode: 'requesting',
  responseChars: 0,
  activeToolCount: 0,
  turnStart: 0,
  lastUserText: '',
  pending: [],
  notifications,
  contextWindow: undefined,
  reasoningEffort: 'high',
  effortLevels: [],
  activityEnabled: false,
  contextBarEnabled: true,
  statusBar: {},
  agentPreset: 'standard',
  goal: undefined,
  todos: [],
  mode: { id: 'default', plan: false, sandbox: 'workspace-write', approval: 'ask' },
  modeIndex: 0,
  sessionColor: '',
  promptSessionLabel: false,
  cycleMode() {},
  commandList: mockCommands,
  commandCompletions,
  contextSegments: { system: 0, prompt: 0, assistant: 0, thinking: 0, tools: 0 },
  notify(text, options) { notifications.push({ text: String(text), options }) },
  pushLocal() {},
  subscribe(l) { listenerSet.add(l); return () => listenerSet.delete(l) },
  emit() { channel.version += 1; for (const l of listenerSet) l() },
  submit(text) { submitted.push(String(text)) },
  steer(text) { steered.push(String(text)) },
  removePending: () => true,
  cancelCalls: 0,
  cancel() { channel.cancelCalls += 1 },
  interruptAndDeliver: () => 0,
  clear() {},
  loadOlder: () => 0,
  listModels: async () => [],
  listFiles: async () => [],
  listSessions: async () => [],
  setResumeTarget() {},
  setActivityFrames: () => true,
  activityFrames: 'moon8',
  runExternalCommand: async () => '',
  mcpStatus: () => [],
  exportSession: () => null,
  initWorkspace: () => null,
  doctorInfo: () => [],
  listSubagents: async () => [],
  listPresets: async () => [],
  switchPreset: async () => false,
  switchModel: async () => false,
  rewindTo: async () => null,
  resumeTo: async () => ({ ok: false, reason: 'unavailable' }),
  newSession: async () => false,
  compact() {},
}

const { stdout, stderr, stdin } = makeStreams()
const instance = await render(
  React.createElement(Chat, {
    channel,
    questionStore: { subscribe: () => () => {}, getSnapshot: () => null, answerCurrent: () => {} },
    onExit() {},
  }),
  { stdout, stderr, stdin, exitOnCtrlC: false, patchConsole: false },
)
await sleep(700)
setLang('en')

const screen = () => viewportLines(term).join('\n')
const badge = () => ['COMMAND', 'INSERT', 'NORMAL'].find(label => screen().includes(label)) ?? 'none'
const notice = re => notifications.some(n => re.test(String(n.text)))
const promptText = () => {
  const match = screen().match(/^\s*⌸?\s*[❯]\s*(.*)$/m)
  const raw = match === null ? '' : (match[1] ?? '')
  return raw.replace(/[╭╮╰╯─│═║⛶⌸]+/g, '').trim()
}
const draft = () => promptText().replace(/^(COMMAND|INSERT|NORMAL)\s*/, '')
const clearDraft = async () => {
  stdin.write('\x03')
  await settle(() => draft() === '')
}

// ── vim is on by default: INSERT badge ────────────────────
check('default vim on: INSERT badge', await settled(() => badge() === 'INSERT'), badge())

// ── working turn: INSERT Esc→NORMAL; NORMAL Esc interrupts ─
channel.working = true
const cancelsBefore = channel.cancelCalls
stdin.write('\x1b') // INSERT → NORMAL, no interrupt
await settle(() => badge() === 'NORMAL')
check('working: INSERT Esc switches NORMAL without interrupting', channel.cancelCalls === cancelsBefore, `cancel=${channel.cancelCalls}`)
stdin.write('\x1b') // NORMAL: interrupt
check('working: NORMAL Esc interrupts', await settled(() => channel.cancelCalls === cancelsBefore + 1), `cancel=${channel.cancelCalls}`)
channel.working = false
stdin.write('i') // back to INSERT for the input tests
await settle(() => badge() === 'INSERT')

// ── INSERT: plain Enter inserts a newline, never submits ──
stdin.write('hello')
await settle(() => screen().includes('hello'))
stdin.write('\r')
await settle(() => draft() === 'hello')
stdin.write('world')
check(
  'INSERT Enter inserts a newline and does not submit',
  await settled(() => screen().includes('hello') && screen().includes('world') && submitted.length === 0),
  JSON.stringify({ screen: screen(), submitted }),
)
check('INSERT badge stays after newline', badge() === 'INSERT', badge())

// ── Termux paste: plain CR/LF chunks stay data ────────────
stdin.write('line1\rline2\rline3\r')
check(
  'chunked CR paste inserts newlines and does not submit',
  await settled(() => ['line1', 'line2', 'line3'].every(line => screen().includes(line)) && submitted.length === 0),
  JSON.stringify({ screen: screen(), submitted }),
)
stdin.write('crlfone\r\ncrlftwo')
check(
  'CRLF paste inserts newlines and does not submit',
  await settled(() => screen().includes('crlfone') && screen().includes('crlftwo') && submitted.length === 0),
  JSON.stringify({ submitted }),
)
await clearDraft()

// ── unknown slash path: INSERT fallback, Enter newlines ───
stdin.write('/tmp/file')
check(
  'unknown slash path falls back to INSERT',
  await settled(() => badge() === 'INSERT' && screen().includes('/tmp/file')),
  JSON.stringify({ badge: badge(), screen: screen() }),
)
stdin.write('\r')
await settle(() => screen().includes('/tmp/file'))
stdin.write('tail')
check(
  'unknown path Enter inserts a newline without submitting',
  await settled(() => screen().includes('tail') && submitted.length === 0),
  JSON.stringify({ screen: screen(), submitted }),
)
await clearDraft()

// ── command prefix: COMMAND badge; Esc preserves it ───────
stdin.write('/sett')
check(
  '/sett is a COMMAND draft with completion',
  await settled(() => badge() === 'COMMAND' && screen().includes('/sett') && screen().includes('settings')),
  JSON.stringify({ badge: badge(), screen: screen() }),
)
stdin.write('\x1b')
check('COMMAND Esc switches to NORMAL', await settled(() => badge() === 'NORMAL'), badge())
check('/sett draft preserved on NORMAL', screen().includes('/sett') && submitted.length === 0, JSON.stringify(screen()))
stdin.write('\x1b')
await sleep(120) // 固定窗: NORMAL Esc must not clear the command draft
check('NORMAL Esc keeps the command draft', screen().includes('/sett') && badge() === 'NORMAL', JSON.stringify(screen()))
await clearDraft()

// ── NORMAL `/` opens COMMAND; NORMAL Enter executes ───────
stdin.write('/')
check('NORMAL / enters COMMAND', await settled(() => badge() === 'COMMAND' && screen().includes('/')), badge())
stdin.write('vi')
check('/vi stays COMMAND', await settled(() => badge() === 'COMMAND' && screen().includes('/vi')), badge())
stdin.write('\x1b')
check('Esc from COMMAND keeps /vi', await settled(() => badge() === 'NORMAL' && screen().includes('/vi')), badge())
notifications.length = 0
stdin.write('\r')
check(
  'NORMAL Enter executes completed command',
  await settled(() => notice(/vim mode off/i) && badge() === 'none' && submitted.length === 0),
  JSON.stringify({ notifications, badge: badge(), screen: screen() }),
)

// ── COMMAND Enter executes completed prefix as well ───────
await sleep(120) // 固定窗: handleEnter's 80ms Enter debounce has elapsed
notifications.length = 0
stdin.write('/vim')
await settle(() => screen().includes('/vim'))
await sleep(120) // 固定窗: separate the typed line from the Enter key
stdin.write('\r')
await settle(() => notice(/vim mode on/i))
check('re-enabled vim lands in INSERT', await settled(() => badge() === 'INSERT'), badge())
stdin.write('/vi')
check('COMMAND prefix /vi recognized again', await settled(() => badge() === 'COMMAND'), badge())
await sleep(120) // 固定窗: separate from the enabling Enter
notifications.length = 0
stdin.write('\r')
check(
  'COMMAND Enter completes and executes /vi',
  await settled(() => notice(/vim mode off/i) && badge() === 'none' && submitted.length === 0),
  JSON.stringify({ notifications, badge: badge(), screen: screen() }),
)

check('no submit/steer happened during vim input checks', submitted.length === 0 && steered.length === 0, JSON.stringify({ submitted, steered }))

instance.unmount()
console.log(failed === 0 ? '\nall vim mobile-input checks passed' : `\n${failed} vim mobile-input check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
