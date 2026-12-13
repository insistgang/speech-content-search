const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8')

function extract(name, nextName, context) {
  const start = source.indexOf(`  async function ${name}(`)
  const end = source.indexOf(`  ${nextName}`, start)
  return new Function(...Object.keys(context), source.slice(start, end) + `\nreturn ${name};`)(...Object.values(context))
}

test('keyword search preserves UUID returned by the backend', async () => {
  const id = '12345678-abcd-4321-abcd-123456789012'
  const elements = { 'search-query': { value: '' }, 'search-keyword-set': { value: id }, 'search-mode': { value: 'exact' }, 'results-empty': {} }
  const requests = []
  const handle = extract('handleSearch', 'async function handleKeywordCreate', {
    byId: name => elements[name] || {},
    searchResults: { replaceChildren() {} }, setMessage() {}, renderSearchResults() {},
    jsonOptions: (method, body) => ({ method, body }), errorText: String,
    requestJson: async (url, options) => { requests.push({ url, options }); return { count: 0, results: [] } }
  })
  const button = { disabled: false }
  await handle({ preventDefault() {}, currentTarget: { querySelector: () => button } })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].options.body.keyword_set_id, id)
  assert.equal(button.disabled, false)
})

test('folder import summary counts the imported array', async () => {
  const messages = []
  const handle = extract('handleFolderImport', 'async function retryVideo', {
    byId: name => name === 'folder-path' ? { value: '访谈资料' } : {},
    setMessage: (_element, text) => messages.push(text), currentProvider: () => 'sidecar',
    jsonOptions: (method, body) => ({ method, body }), errorText: String,
    requestJson: async () => ({ imported: [{ video: { id: 'one' } }, { video: { id: 'two' } }], errors: [] }),
    describeFolderError: String, refreshLists: async () => true, beginTaskPolling() {}
  })
  await handle({ preventDefault() {}, currentTarget: { querySelector: () => ({ disabled: false }) } })
  assert.equal(messages.some(text => text.includes('提交 2 个视频')), true)
})

test('opening another result cleans old media listeners and seeks only the current result', () => {
  const start = source.indexOf('  function openVideo(')
  const end = source.indexOf('  function scheduleTaskPoll', start)
  const listeners = new Map()
  const player = {
    readyState: 0, duration: 60, currentTime: 0, plays: 0,
    pause() {}, load() {}, play() { this.plays++; return Promise.resolve() },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn) },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
  }
  const elements = { 'player-title': {}, 'player-note': {} }
  const open = new Function('videoPlayer', 'playerPanel', 'byId', 'formatTimestamp', 'setMessage',
    'let playbackToken = 0; let cleanupPlayback = () => {};\n' + source.slice(start, end) + '\nreturn openVideo;')(
      player, { scrollIntoView() {} }, id => elements[id], String, () => {})
  for (let i = 1; i <= 10; i++) open(String(i), `video ${i}`, i * 1000)
  assert.equal(listeners.get('loadedmetadata').size, 1)
  assert.equal(listeners.get('error').size, 1)
  for (const fn of listeners.get('loadedmetadata')) fn()
  assert.equal(player.currentTime, 10)
  assert.equal(player.plays, 1)
  assert.equal(listeners.get('loadedmetadata').size, 0)
})

test('media errors remain visible after metadata and playback use the current source', () => {
  const start = source.indexOf('  function openVideo(')
  const end = source.indexOf('  function scheduleTaskPoll', start)
  const listeners = new Map()
  const elements = { 'player-title': {}, 'player-note': {} }
  const player = {
    readyState: 0, duration: 60, pause() {}, play() {},
    load() { listeners.get('loadedmetadata')() },
    addEventListener(type, fn) { listeners.set(type, fn) },
    removeEventListener(type) { listeners.delete(type) },
  }
  const open = new Function('videoPlayer', 'playerPanel', 'byId', 'formatTimestamp', 'setMessage',
    'let playbackToken = 0; let cleanupPlayback = () => {};\n' + source.slice(start, end) + '\nreturn openVideo;')(
      player, { scrollIntoView() {} }, id => elements[id], String, () => {})
  open('a/b', 'test', 5000)
  assert.equal(player.src, '/api/videos/a%2Fb/file')
  assert.equal(player.currentTime, 5)
  listeners.get('error')()
  assert.match(elements['player-note'].textContent, /无法读取该视频文件/)
})
