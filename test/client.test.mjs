import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
function ArchiveIcon() {}

function mount(initial, locale = 'en') {
  let stateOverrides = []
  let messages
  const slots = new Map()
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState(value) {
      return [stateOverrides.length > 0 ? stateOverrides.shift() : value?.phase === 'loading' ? initial : value, () => {}]
    },
    useRef: () => ({ current: null }),
    useMemo: callback => callback(),
    useEffect() {},
  }
  const t = (key, replacements = {}) => (messages[locale][key] ?? key)
    .replace(/\{([^}]+)\}/g, (text, field) => replacements[field] ?? text)
  const ctx = {
    effect: callback => callback(),
    locale: { register: (_, dictionary) => { messages = dictionary }, bind: () => t },
    slots: {
      inject: (_, callback) => callback(),
      register(options, component) { slots.set(options.name, { options, component }) },
    },
  }
  const modules = {
    react,
    '@deepseek-ai/dsh-client-ui-primitives': { IconArchiveOutlineMedium: ArchiveIcon },
  }
  runInNewContext(source, { window: { __ModuleLoader__: { load: ({ factory }) => factory(id => modules[id]).apply(ctx) } } })
  const render = (view, props, ...state) => {
    stateOverrides = state
    return view(props)
  }
  const section = slots.get('settings.section')
  const page = render(section.component, {
    ...section.options.inject(), t,
    useWorkspaces: selector => selector({ archivedSessionIds: initial.items.map(item => item.sessionId) }),
    useSessions: selector => selector({ byId: {}, ids: [] }),
  })
  return { t, page, render, slots }
}

function* elements(node) {
  if (Array.isArray(node)) {
    for (const child of node) yield* elements(child)
  } else if (node && typeof node === 'object') {
    yield node
    yield* elements(node.children)
  }
}

const initial = overrides => ({ phase: 'ready', loaded: true, items: [], blank: [], orphans: [], pending: [], ...overrides })
const button = (dom, caption) => [...elements(dom)].find(node => node.type === 'button' && node.children.includes(caption))

test('the cleanup entry renders the shared archive icon at the size set by Settings', () => {
  const { slots } = mount(initial({}))
  const icon = slots.get('settings.section.icon')
  assert.equal(icon.options.id, slots.get('settings.section').options.id)
  const graphic = icon.component({ size: 16 })
  assert.equal(graphic.type, ArchiveIcon)
  assert.equal(graphic.props.size, 16)
})

test('shows the active storage and the record format with one reason for disabled deletion', () => {
  const storage = { backend: 'sqlite', canDelete: false }
  const items = [{ sessionId: 'legacy', storageFormat: 'jsonl', deleteBlocked: 'unsupported-storage' }]
  const { t, page, render } = mount(initial({ storage, items }), 'zh')
  const pageElements = [...elements(page)]
  assert.ok(pageElements.some(node => node.children.includes(t('storageBackend', { format: 'SQLite' }))))
  const notice = pageElements.find(node => node.children.includes(t('storageReadOnly')))
  assert.ok(notice.props.id)
  const row = pageElements.find(node => node.type.name === 'ArchivedRow')
  const view = render(row.type, row.props)
  assert.ok([...elements(view)].some(node => node.children.includes(t('storageFormat', { format: 'JSONL' }))))
  const deleteButton = button(view, t('delete'))
  assert.equal(deleteButton.props.disabled, true)
  assert.equal(deleteButton.props['aria-describedby'], notice.props.id)
  assert.ok(![...elements(view)].some(node => node.children.includes(t('error.unsupported-storage'))))
})

test('a pending bulk confirmation cannot submit while busy or for a changed candidate set', () => {
  const items = [{ sessionId: 'first', live: false }, { sessionId: 'second', live: false }]
  const { t, page, render } = mount(initial({ items }))
  const group = [...elements(page)].find(node => node.type.name === 'GroupHeader')
  const chosen = JSON.stringify(items.map(item => item.sessionId))
  let calls = 0
  const onDeleteAll = () => { calls += 1 }
  const confirmation = props => button(render(group.type, { ...group.props, onDeleteAll, ...props }, chosen), t('confirmDelete'))

  const blocked = confirmation({ disabled: true })
  assert.equal(blocked.props.disabled, true)
  blocked.props.onClick()
  const changed = confirmation({ items: [items[0], { sessionId: 'replacement', live: false }] })
  assert.equal(changed.props.disabled, true)
  changed.props.onClick()
  assert.equal(calls, 0)
  confirmation({}).props.onClick()
  assert.equal(calls, 1)
})

test('recovery shows the uncommitted path and only offers retry for committed transactions', () => {
  const pending = [
    { sessionId: 'interrupted', transactionId: 'first', state: 'prepared', path: '/fixture/prepared-first' },
    { sessionId: 'cleanup', transactionId: 'second', state: 'committed', path: '/fixture/committed-second' },
  ]
  const { t, page, render } = mount(initial({ pending }), 'zh')
  const dom = [...elements(page)]
  assert.ok(dom.some(node => node.type === 'code' && node.children.includes('/fixture/prepared-first')))
  const headings = dom.filter(node => node.type === 'h3' || node.type.name === 'GroupHeader')
  assert.equal(headings[0].children[0], t('pendingTitle'))
  assert.equal(headings[1].props.title, t('archivedTitle'))
  const rows = dom.filter(node => node.type.name === 'ArchivedRow')
  assert.equal(rows.length, 1)
  const [retry] = rows
  const requests = []
  const view = render(retry.type, { ...retry.props, onDelete: (...args) => { requests.push(args) } }, true, null)
  assert.ok([...elements(view)].some(node => node.type === 'code' && node.children.includes('/fixture/committed-second')))
  button(view, t('retryCleanup')).props.onClick()
  assert.equal(requests.length, 1)
  const [[id, title, options]] = requests
  assert.equal(id, 'cleanup')
  assert.equal(title, 'cleanup')
  assert.equal(options.transactionId, 'second')
})
