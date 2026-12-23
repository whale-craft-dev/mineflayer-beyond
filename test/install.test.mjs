import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

import beyond from '../index.js'

const require = createRequire(import.meta.url)

test('install() 把 26.2 至 26.4.1 注册进 minecraft-data', () => {
  const report = beyond.install()

  const mcd = require('minecraft-data')
  assert.equal(mcd('26.2').version.version, 776)
  assert.equal(mcd('26.3').version.version, 777)
  assert.ok(mcd('26.3').blocksArray.length > 1000)
  assert.equal(mcd('26.4').version.version, 778)
  assert.equal(mcd('26.4.1').version.version, 779)
  assert.equal(mcd(779).version.minecraftVersion, '26.4.1')
  assert.ok(mcd('26.4.1').blocksArray.length > mcd('26.3').blocksArray.length)
  assert.deepEqual(report.packs.map(pack => pack.minecraftVersion), ['26.2', '26.3', '26.4', '26.4.1'])
  assert.ok(report.packs.every(pack => pack.native === false))
})

test('install() 放宽 mineflayer 的版本闸门', () => {
  beyond.install()
  const mineflayer = require('mineflayer')

  assert.equal(mineflayer.latestSupportedVersion, '26.4.1')
  assert.ok(mineflayer.testedVersions.includes('26.2'))
  assert.ok(mineflayer.testedVersions.includes('26.3'))
  assert.ok(mineflayer.testedVersions.includes('26.4'))
  assert.ok(mineflayer.testedVersions.includes('26.4.1'))
  assert.equal(mineflayer.oldestSupportedVersion, '1.8.8')
})

test('install() 是幂等的', () => {
  const first = beyond.install()
  const second = beyond.install()
  assert.equal(first, second)
})

test('自检项全绿', () => {
  const report = beyond.install()
  assert.ok(report.checks.length >= 6)
  assert.deepEqual(report.checks.filter(check => !check.ok), [])
})

test('26.3 需要的新原生类型 entityDelta 被注册进 minecraft-protocol', () => {
  beyond.install()
  const types = require('minecraft-protocol/src/datatypes/minecraft.js')
  assert.equal(typeof types.entityDelta, 'object')
  assert.equal(types.entityDelta.length, 3)
})

test('entityDelta 线性/分段两种编码都能读', () => {
  const [read] = require('minecraft-protocol/src/datatypes/minecraft.js').entityDelta
  // properties=0（onGround=false, stepCount=0）+ 3×i16
  const linear = Buffer.from([0x00, 0x00, 0x10, 0x00, 0x20, 0xff, 0xf0])
  const a = read(linear, 0)
  assert.equal(a.size, 7)
  assert.deepEqual({ dX: a.value.dX, dY: a.value.dY, dZ: a.value.dZ }, { dX: 16, dY: 32, dZ: -16 })
  assert.equal(a.value.steps.length, 1)

  // properties=0b101（onGround, stepCount=2），两组 {ticks, dX, dY, dZ}
  const stepped = Buffer.from([
    0x05,
    0x01, 0x00, 0x01, 0x00, 0x02, 0x00, 0x03,
    0x01, 0x00, 0x04, 0x00, 0x05, 0x00, 0x06
  ])
  const b = read(stepped, 0)
  assert.equal(b.size, 15)
  assert.deepEqual({ dX: b.value.dX, dY: b.value.dY, dZ: b.value.dZ }, { dX: 5, dY: 7, dZ: 9 })
  assert.equal(b.value.onGround, true)
})

test('prismarine-chunk 能给新版本挑出实现', () => {
  beyond.install()
  const mcd = require('minecraft-data')
  const registry = require('prismarine-registry')('26.3')
  const Chunk = require('prismarine-chunk')(registry)
  assert.equal(typeof Chunk, 'function')
  assert.ok(mcd('26.3').blocksByName.stone)
})

test('prismarine-physics 的特性表补上了新版本', () => {
  beyond.install()
  const features = require('prismarine-physics/lib/features.json')
  const gravity = features.find(feature => feature.name === 'proportionalLiquidGravity')
  assert.ok(gravity.versions.includes('26.2'))
  assert.ok(gravity.versions.includes('26.3'))
})

test('26.4 原生类型支持分段起始标志、可空 VarInt 和完整 VarLong', () => {
  beyond.install()
  const types = require('minecraft-protocol/src/datatypes/minecraft.js')
  const [read, write, sizeOf] = types.entityDeltaV2
  const value = { onGround: true, startImmediately: true, steps: [{ ticks: 2, dX: 16, dY: -32, dZ: 48 }] }
  const buffer = Buffer.alloc(sizeOf(value))
  assert.equal(write(value, buffer, 0), buffer.length)
  assert.deepEqual([...buffer], [3, 1, 2, 0, 16, 255, 224, 0, 48])
  assert.deepEqual(read(buffer, 0).value, { dX: 16, dY: -32, dZ: 48, ...value })
  assert.equal(types.nullableVarInt[0](Buffer.from([0]), 0).value, null)
  assert.equal(types.nullableVarInt[0](Buffer.from([0x80, 1]), 0).value, 127)
  const large = 2n ** 60n
  const [readLong, writeLong, sizeLong] = types.varlong
  const longBuffer = Buffer.alloc(sizeLong(large))
  writeLong(large, longBuffer, 0)
  assert.equal(readLong(longBuffer, 0).value, large)
})

test('26.4.1 密钥交换与官方 Java SessionKeyExchange 测试向量一致', () => {
  const crypto = require('node:crypto')
  const { deriveSession } = require('../lib/login-26.4')
  // RFC 7748 的 X25519 测试密钥。预期值来自 26.4.1 原版服务端的 SessionKeyExchange。
  const privateKey = crypto.createPrivateKey({
    key: Buffer.from('302e020100300506032b656e0422042077076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a', 'hex'),
    type: 'pkcs8', format: 'der'
  })
  const publicKey = crypto.createPublicKey(privateKey)
  const keys = deriveSession({
    publicKey: Buffer.from('302a300506032b656e032100de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f', 'hex'),
    salt: 123456789012345678n,
    serverId: 'BeyondServer',
    shouldAuthenticate: true
  }, 'BeyondClient', 779, { privateKey, publicKey })
  assert.equal(keys.signature.toString('hex'), '0709ddece1602223c35f435915bce654a1a1fb80c5d0c301a94cefe0c1e7fa68')
  assert.equal(keys.serverId, '6G9JNSFG7T67USUL4LVRF5U663B230BOFU0PJSSC')
  assert.equal(keys.cipher.update(Buffer.from('1020304050607080', 'hex')).toString('hex'), 'a855cb28f914f7f7')
  assert.equal(keys.decipher.update(Buffer.from('1c6e063d92361a79', 'hex')).toString('hex'), '0102030405060708')
})

test('26.4.1 每方块 biome 和小端光照可以完整往返', () => {
  beyond.install()
  const registry = require('prismarine-registry')('26.4.1')
  const Chunk = require('prismarine-chunk')(registry)
  const first = { x: 0, y: -64, z: 0 }
  const second = { x: 1, y: -64, z: 0 }
  const chunk = new Chunk({ minY: -64, worldHeight: 16 })
  chunk.setBiome(first, registry.biomesByName.plains.id)
  chunk.setBiome(second, registry.biomesByName.forest.id)
  const light = Buffer.alloc(2048)
  light[0] = 0x21
  chunk.loadParsedLight([light], [], Buffer.from([2]), Buffer.alloc(0), Buffer.alloc(0), Buffer.alloc(0))
  const loaded = new Chunk({ minY: -64, worldHeight: 16 })
  loaded.load(chunk.dump())
  const savedLight = chunk.dumpLight()
  loaded.loadParsedLight(savedLight.skyLight, savedLight.blockLight, savedLight.skyLightMask, savedLight.blockLightMask, savedLight.emptySkyLightMask, savedLight.emptyBlockLightMask)
  assert.equal(loaded.getBlock(first).biome.name, 'plains')
  assert.equal(loaded.getBlock(second).biome.name, 'forest')
  assert.equal(loaded.getSkyLight(first), 1)
  assert.equal(loaded.getSkyLight(second), 2)
})

test('26.4 窗口编号和带组件物品拆分保持正确', () => {
  beyond.install()
  const registry = require('prismarine-registry')('26.4')
  const windows = require('prismarine-windows')(registry)
  assert.equal(windows.createWindow(1, 9, 'anvil').type, 'minecraft:anvil')
  assert.equal(windows.createWindow(1, 22, 'smithing').craftingResultSlot, 3)
  const Item = require('prismarine-item')(registry)
  const item = new Item(registry.itemsByName.stone.id, 8)
  item.components.push({ type: 'max_stack_size', data: 16 })
  const inventory = windows.createWindow(0, 'minecraft:inventory', 'Inventory')
  inventory.updateSlot(36, item)
  inventory.splitSlot(item)
  assert.equal(inventory.selectedItem.count, 4)
  assert.deepEqual(inventory.selectedItem.components, item.components)
  assert.ok(Item.equal(inventory.selectedItem, item))
})
