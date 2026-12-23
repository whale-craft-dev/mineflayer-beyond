import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

import pins from '../lib/pins.js'

const require = createRequire(import.meta.url)

test('package.json 是无 BOM 的有效 JSON', () => {
  assert.doesNotThrow(() => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')))
})

function stackWith (overrides = {}) {
  const versions = { ...pins.PINNED, ...overrides }
  const stack = {}
  for (const [name, version] of Object.entries(versions)) {
    if (version !== null) stack[name] = { version }
  }
  return stack
}

test('版本全对时通过', () => {
  assert.deepEqual(pins.checkPins(stackWith(), {}), { ok: true, problems: [], allowed: false })
})

test('mineflayer 版本不符时直接抛错，并说清楚要什么', () => {
  assert.throws(
    () => pins.checkPins(stackWith({ mineflayer: '4.40.0' }), {}),
    err => {
      assert.equal(err.code, 'BEYOND_PINNED_VERSION')
      assert.ok(err.message.includes(`mineflayer: 需要 ${pins.PINNED.mineflayer}，实际 4.40.0`))
      assert.ok(err.message.includes(`npm i mineflayer@${pins.PINNED.mineflayer}`))
      return true
    }
  )
})

test('传递依赖版本不符也算不符', () => {
  assert.throws(
    () => pins.checkPins(stackWith({ 'minecraft-data': '3.120.0' }), {}),
    /minecraft-data: 需要 3\.119\.0，实际 3\.120\.0/
  )
})

test('BEYOND_ALLOW_UNPINNED=1 时只警告不抛错', () => {
  const warnings = []
  const result = pins.checkPins(stackWith({ mineflayer: '4.40.0' }), {
    allowUnpinned: true,
    warn: message => warnings.push(message)
  })
  assert.equal(result.ok, false)
  assert.equal(result.allowed, true)
  assert.equal(warnings.length, 1)
})

test('package.json 的 peerDependencies 与 PINNED 一致', () => {
  const pkg = require('../package.json')
  assert.deepEqual(pkg.peerDependencies, pins.PINNED)
  for (const [name, version] of Object.entries(pins.PINNED)) {
    assert.equal(pkg.devDependencies[name], version)
  }
  assert.deepEqual(pins.mineflayerVersions, [pins.PINNED.mineflayer])
})
