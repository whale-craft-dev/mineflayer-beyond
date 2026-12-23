import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { on } from 'node:events'

import beyond from '../index.js'
import { startFakeServer, waitFor } from '../test-support/fake-server.mjs'

const require = createRequire(import.meta.url)

async function connectAndInspect (minecraftVersion, protocolVersion, { expectReady = true, createBot = beyond.createBot, inspect, version = false } = {}) {
  const fake = await startFakeServer({ version: minecraftVersion })
  let client
  let initialConfirm
  fake.server.once('playerJoin', player => {
    client = player
    client.once('teleport_confirm', packet => { initialConfirm = packet })
  })
  const bot = createBot({
    host: '127.0.0.1',
    port: fake.port,
    username: `Beyond${minecraftVersion.replace(/\D/g, '')}`,
    version,
    physicsEnabled: false,
    logErrors: false
  })

  const readyPromise = expectReady ? waitFor(bot, 'beyond:ready') : null
  const spawnPromise = waitFor(bot, 'spawn')
  const timePromise = waitFor(bot, 'time')

  try {
    if (readyPromise) {
      const [ready] = await readyPromise
      assert.equal(ready.minecraftVersion, minecraftVersion)
      assert.equal(ready.protocolVersion, protocolVersion)
      assert.equal(bot.beyond.ready, true)
      assert.equal(bot.beyond.pack, minecraftVersion)
    }
    await spawnPromise
    await timePromise

    assert.equal(bot.version, minecraftVersion)
    assert.equal(bot.protocolVersion, protocolVersion)
    assert.equal(bot.registry.version.majorVersion, minecraftVersion === '26.4.1' ? '26.4' : minecraftVersion)
    assert.ok(bot.entity && bot.entity.position, 'bot 应该有实体位置')
    assert.equal(bot.time.timeOfDay, 6000, 'update_time 的 totalTicks 应该被解析成 6000')
    if (expectReady) assert.ok(bot.time.clocks.overworld, '应该记录 overworld 的时间钟')
    await waitFor(client, 'tick_end')
    if (protocolVersion >= 777) {
      assert.deepEqual(initialConfirm, { teleportId: 1, x: 0.5, y: 64, z: 0.5, yRot: 0, xRot: 0 })
    } else {
      assert.deepEqual(initialConfirm, { teleportId: 1 })
    }
    if (inspect) await inspect(bot, client)
  } finally {
    try { bot.quit() } catch {}
    await fake.close()
  }
}

test('26.2：自动探测 → 登录 → spawn → 时间', async () => {
  beyond.install()
  await connectAndInspect('26.2', 776)
})

test('26.3：自动探测 → 登录 → spawn → 时间', async () => {
  beyond.install()
  await connectAndInspect('26.3', 777)
})

test('26.1 仍然照常工作（没有被补丁带坏）', async () => {
  beyond.install()
  await connectAndInspect('26.1', 775, { expectReady: false })
})

test('26.4：协议 778 独立登录并应用延迟压缩', async () => {
  beyond.install()
  await connectAndInspect('26.4', 778)
})

test('26.4.1：按协议 779 自动探测，并兼容新实体位移', async () => {
  beyond.install()
  await connectAndInspect('26.4.1', 779, { inspect: inspectEntityMove })
})

test('26.4.1：显式传入补丁版本仍使用协议 779', async () => {
  beyond.install()
  await connectAndInspect('26.4.1', 779, { version: '26.4.1' })
})

test('26.4.1：高层物品释放和挥手使用新协议，原始动作编号保持原样', async () => {
  beyond.install()
  await connectAndInspect('26.4.1', 779, {
    async inspect (bot, client) {
      const released = waitFor(client, 'block_dig')
      bot.deactivateItem()
      assert.equal((await released)[0].status, 6)
      const raw = waitFor(client, 'block_dig')
      bot._client.write('block_dig', { status: 2, location: { x: 0, y: 64, z: 0 }, face: 0, sequence: 1 })
      assert.equal((await raw)[0].status, 2)
      const punched = waitFor(client, 'punch')
      bot.swingArm()
      await punched
    }
  })
})

test('26.4.1：创造模式组件以独立 ByteArray 发送', async () => {
  beyond.install()
  await connectAndInspect('26.4.1', 779, {
    async inspect (bot, client) {
      const Item = require('prismarine-item')(bot.registry)
      const item = new Item(bot.registry.itemsByName.stone.id, 8)
      item.components.push({ type: 'max_stack_size', data: 16 })
      const sent = waitFor(client, 'set_creative_slot')
      await bot.creative.setInventorySlot(36, item, 0)
      const [packet] = await sent
      assert.equal(packet.slot, 36)
      assert.equal(packet.item.itemId, item.type)
      assert.deepEqual(packet.item.components, [{ type: 'max_stack_size', data: Buffer.from([16]) }])
    }
  })
})

test('26.2：鞘翅起飞发送正确的实体动作', async () => {
  beyond.install()
  await connectAndInspect('26.2', 776, {
    async inspect (bot, client) {
      const Item = require('prismarine-item')(bot.registry)
      bot.inventory.slots[bot.getEquipmentDestSlot('torso')] = new Item(bot.registry.itemsByName.elytra.id, 1)
      bot.entity.onGround = false
      const action = waitFor(client, 'entity_action')
      await bot.elytraFly()
      const [packet] = await action
      assert.equal(packet.actionId, 'start_fall_flying')
    }
  })
})

async function inspectEntityMove (bot, client) {
  async function sendMove (name, params) {
    const moved = waitFor(bot, 'entityMoved')
    client.write(name, { entityId: 99, ...params })
    const [entity] = await moved
    return entity
  }

  const entity = await sendMove('entity_teleport', {
    x: 10, y: 20, z: 30, dx: 1, dy: 2, dz: 3, yaw: 40, pitch: 10, flags: {}, onGround: true
  })
  assert.deepEqual(entity.position.toArray(), [10, 20, 30])
  assert.deepEqual(entity.velocity.toArray(), [1, 2, 3])

  await sendMove('rel_entity_move', {
    move: { dX: 4096, dY: 0, dZ: 0, onGround: true }
  })
  assert.deepEqual(entity.position.toArray(), [11, 20, 30])

  await sendMove('sync_entity_position', {
    positionType: 'linear', x: 12, y: 21, z: 31, yaw: 30, pitch: 10, headYaw: 30, onGround: true
  })
  assert.deepEqual(entity.position.toArray(), [12, 21, 31])
  assert.deepEqual(entity.velocity.toArray(), [1, 2, 3])

  await sendMove('sync_entity_position', {
    positionType: 'stepped',
    steps: [{ x: 13, y: 22, z: 32, tickOffset: 1 }, { x: 14, y: 23, z: 33, tickOffset: 2 }],
    startImmediately: true, yaw: 30, pitch: 10, headYaw: 30, onGround: true
  })
  assert.deepEqual(entity.position.toArray(), [14, 23, 33])
  assert.deepEqual(entity.velocity.toArray(), [1, 2, 3])

  await sendMove('entity_move_look', {
    move: { dX: 4096, dY: -4096, dZ: 0, onGround: true }, yaw: 0, pitch: 0
  })
  assert.deepEqual(entity.position.toArray(), [15, 22, 33])
}

test('26.3：相对移动和线性、分段实体同步', async () => {
  beyond.install()
  await connectAndInspect('26.3', 777, { inspect: inspectEntityMove })
})

test('26.3：install() 后直接用 mineflayer.createBot 也兼容实体移动', async () => {
  beyond.install()
  await connectAndInspect('26.3', 777, {
    expectReady: false,
    createBot: require('mineflayer').createBot,
    inspect: inspectEntityMove
  })
})

test('26.3：连续传送分别确认各自的绝对坐标和旋转', async () => {
  beyond.install()
  await connectAndInspect('26.3', 777, {
    async inspect (bot, client) {
      const confirms = on(client, 'teleport_confirm', { signal: AbortSignal.timeout(10000) })
      try {
        client.write('position', {
          teleportId: 2, x: 10, y: 65, z: 20, dx: 0, dy: 0, dz: 0, yaw: 30, pitch: 10, flags: {}
        })
        client.write('position', {
          teleportId: 3, x: 2, y: 1, z: -3, dx: 0, dy: 0, dz: 0, yaw: 15, pitch: 5,
          flags: { x: true, y: true, z: true, yaw: true, pitch: true }
        })
        const { value: [first] } = await confirms.next()
        const { value: [second] } = await confirms.next()
        assert.deepEqual(first, { teleportId: 2, x: 10, y: 65, z: 20, yRot: 30, xRot: 10 })
        assert.deepEqual(second, { teleportId: 3, x: 12, y: 66, z: 17, yRot: 45, xRot: 15 })
      } finally {
        await confirms.return()
      }
    }
  })
})

