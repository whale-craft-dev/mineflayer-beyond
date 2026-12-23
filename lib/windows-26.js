'use strict'

const { isDeepStrictEqual } = require('node:util')
const { serialize, deserialize } = require('node:v8')
const { staticRegistries } = require('./gameplay-26')

function installWindows264 (ctx) {
  const itemEntry = ctx.stack['prismarine-item'].entry
  const windowEntry = ctx.stack['prismarine-windows'].entry
  const originalItem = ctx.require(itemEntry)
  const originalWindows = ctx.require(windowEntry)
  const registryLoader = ctx.require(ctx.stack['prismarine-registry'].entry)
  const getRegistry = value => typeof value === 'string' ? registryLoader(value) : value

  function loadItem (value) {
    const registry = getRegistry(value)
    const Item = originalItem(registry)
    if (registry.type === 'pc' && registry.version.version >= 778) {
      Item.equal = function (a, b, matchCount = true, matchNbt = true) {
        if (!a || !b) return a == null && b == null
        return a.type === b.type && a.metadata === b.metadata && (!matchCount || a.count === b.count) &&
          (!matchNbt || (isDeepStrictEqual(a.nbt, b.nbt) &&
            isDeepStrictEqual(new Set(a.components), new Set(b.components)) &&
            isDeepStrictEqual(new Set(a.removedComponents), new Set(b.removedComponents))))
      }
    }
    return Item
  }
  require.cache[itemEntry].exports = loadItem

  require.cache[windowEntry].exports = function (value) {
    const registry = getRegistry(value)
    const result = originalWindows(registry)
    if (registry.type !== 'pc' || registry.version.version < 778) return result

    const menus = staticRegistries(registry.version.minecraftVersion)?.['minecraft:menu']?.entries
    if (!menus) return result
    const names = new Map(Object.entries(menus).map(([name, entry]) => [entry.protocol_id, name]))
    const windows = result.windows
    windows['minecraft:jukebox'] = { ...windows['minecraft:generic_9x3'], key: 'minecraft:jukebox' }
    Object.assign(windows['minecraft:smithing'], { inventory: { start: 4, end: 39 }, slots: 40, craft: 3 })
    for (const [id, name] of names) {
      const window = windows[name === 'minecraft:cartography_table' ? 'minecraft:cartography' : name]
      if (window) window.type = id
    }
    const createWindow = result.createWindow
    result.createWindow = function (id, type, title, slots) {
      const name = names.get(type) ?? type
      return createWindow(id, name === 'minecraft:cartography_table' ? 'minecraft:cartography' : name, title, slots)
    }

    const Item = loadItem(registry)
    const copyItem = (item, count) => {
      const clone = Item.fromNotch(deserialize(serialize(Item.toNotch(item))))
      clone.count = count
      return clone
    }
    const methods = result.Window.prototype
    const mouseClick = methods.mouseClick
    methods.mouseClick = function (click) {
      if (click.slot >= 0 && click.mouseButton === 1 && this.selectedItem && !click.item) {
        const item = copyItem(this.selectedItem, 0)
        this.updateSlot(click.slot, item)
        this.fillSlotWithSelectedItem(item, false)
        return [click.slot]
      }
      return mouseClick.call(this, click)
    }
    methods.splitSlot = function (item) {
      if (!item) return
      this.selectedItem = copyItem(item, Math.ceil(item.count / 2))
      item.count -= this.selectedItem.count
      if (item.count === 0) this.updateSlot(item.slot, null)
    }
    methods.middleClick = function (click, gamemode) {
      if (!this.selectedItem && gamemode === 1 && click.item) this.selectedItem = copyItem(click.item, click.item.stackSize)
      return []
    }
    const fillSlotsWithItem = methods.fillSlotsWithItem
    methods.fillSlotsWithItem = function (slots, item, lastToFirst) {
      return fillSlotsWithItem.call(this, slots.filter(slot => Item.equal(slot, item, false)), item, lastToFirst)
    }
    return result
  }
}

module.exports = { installWindows264 }
