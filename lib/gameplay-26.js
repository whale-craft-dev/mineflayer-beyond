'use strict'

const { AsyncLocalStorage } = require('node:async_hooks')
const data = require('./data')

const PATCHED = Symbol.for('mineflayer-beyond.gameplay26')

function staticRegistries (version) {
  const pack = data.byMajorVersion(version)
  return pack?.staticData.registries ?? data.byMajorVersion(pack?.baseVersion)?.staticData.registries
}

function patchGameplay (bot) {
  if (bot.protocolVersion < 777 || !data.byMajorVersion(bot.version) || bot[PATCHED]) return
  bot[PATCHED] = true
  const client = bot._client
  const modern = bot.protocolVersion >= 778
  const actions = new AsyncLocalStorage()

  function scoped (method, action) {
    return function (...args) { return actions.run(action, () => method.apply(this, args)) }
  }

  for (const [method, action] of Object.entries({ dig: 'dig', deactivateItem: 'release', activateBlock: 'interact', _genericPlace: 'interact', attack: 'attack' })) {
    if (typeof bot[method] === 'function') bot[method] = scoped(bot[method], action)
  }
  // digging.js replaces stopDigging for each dig. Keep abort calls in the same
  // action scope without changing protocol IDs supplied by raw client users.
  if (typeof bot.stopDigging === 'function') {
    let stopDigging = scoped(bot.stopDigging, 'dig')
    Object.defineProperty(bot, 'stopDigging', {
      configurable: true,
      enumerable: true,
      get: () => stopDigging,
      set: method => { stopDigging = typeof method === 'function' ? scoped(method, 'dig') : method }
    })
  }

  let hashSlot
  if (modern) {
    bot.registry.registries = staticRegistries(bot.version)
    bot.registry.serverRegistryEntries = {}
    client.on('registry_data', ({ id, entries }) => { bot.registry.serverRegistryEntries[id] = entries })
    const hasher = require('./item-hash/hashedSlot')(bot.registry)
    if (typeof bot.creative?.setInventorySlot === 'function') {
      bot.creative.setInventorySlot = scoped(bot.creative.setInventorySlot, 'creative')
    }
    const componentHash = component => {
      try { return hasher.hashComponent(component.type, component.data) ?? 0 } catch { return 0 }
    }
    hashSlot = slot => {
      if (!slot || slot.itemCount === 0) return null
      if (slot.addedComponentCount === undefined) return slot
      return {
        itemId: slot.itemId,
        itemCount: slot.itemCount,
        components: slot.components.filter(c => !hasher.NOT_HASHED.has(c.type)).map(c => ({
          type: c.type, hash: componentHash(c)
        })),
        removeComponents: slot.removeComponents
      }
    }

    if (bot.inventory) {
      const Item = require('prismarine-item')(bot.registry)
      client.on('set_cursor_item', ({ contents }) => {
        const item = Item.fromNotch(contents)
        bot.inventory.selectedItem = item
        if (bot.currentWindow) bot.currentWindow.selectedItem = item
      })
    }
    client.on('chunk_biomes', ({ biomes }) => {
      for (const { position, data } of biomes) bot.world?.getColumn(position.x, position.z)?.loadBiomes(data)
    })
    client.on('add_entity_motion', ({ entityId, velocity }) => {
      bot.entities?.[entityId]?.velocity.translate(velocity.x, velocity.y, velocity.z)
    })
  }

  const write = client.write
  client.write = function (name, params) {
    const action = actions.getStore()
    if (name === 'block_dig') {
      if (action === 'dig' && (params.status === 1 || params.status === 2)) params = { ...params, status: params.status + 1 }
      if (action === 'release' && params.status === 5) params = { ...params, status: 6 }
    } else if (name === 'arm_animation') {
      if (action === 'interact' || (action === 'attack' && bot.game?.gameMode === 'spectator')) return
      name = bot.game?.gameMode === 'spectator' ? 'spectator_action' : 'punch'
      params = name === 'punch' ? {} : { entityId: null }
    } else if (modern && name === 'attack' && bot.game?.gameMode === 'spectator') {
      name = 'spectator_action'
    } else if (name === 'use_entity' && params.hand === undefined) {
      params = { ...params, hand: 0 }
    } else if (modern && name === 'update_sign' && params.signTextSlot === undefined) {
      params = { ...params, signTextSlot: params.isFrontText ? 1 : 0 }
    } else if (modern && name === 'window_click') {
      params = { ...params, changedSlots: params.changedSlots.map(s => ({ ...s, item: hashSlot(s.item) })), cursorItem: hashSlot(params.cursorItem) }
    } else if (modern && name === 'set_creative_slot' && action === 'creative' && params.item?.itemCount > 0) {
      // 26.4 的 UntrustedSlotComponent 将每个组件的 payload 包成 ByteArray。
      const proto = client.serializer.proto
      const components = params.item.components.map(component => {
        const encoded = proto.createPacketBuffer('SlotComponent', component)
        const prefix = proto.createPacketBuffer('SlotComponentType', component.type)
        return { type: component.type, data: encoded.subarray(prefix.length) }
      })
      params = { ...params, item: { ...params.item, components } }
    }
    return write.call(this, name, params)
  }
}

module.exports = { patchGameplay, staticRegistries }
