'use strict'

const path = require('path')

function installNullableVarInt (ctx) {
  const dir = ctx.stack['minecraft-protocol'].dir
  const types = ctx.require(path.join(dir, 'src', 'datatypes', 'minecraft.js'))
  const compiler = ctx.require(path.join(dir, 'src', 'datatypes', 'compiler-minecraft.js'))
  if (types.nullableVarInt) return { installed: false }

  const [readVarInt, writeVarInt, sizeOfVarInt] = require('protodef').types.varint
  function read (buffer, offset) {
    const { value, size } = readVarInt(buffer, offset)
    return { value: value === 0 ? null : (value - 1) | 0, size }
  }
  function write (value, buffer, offset) {
    return writeVarInt(value == null ? 0 : value + 1, buffer, offset)
  }
  function sizeOf (value) {
    return sizeOfVarInt(value == null ? 0 : value + 1)
  }
  types.nullableVarInt = [read, write, sizeOf]
  compiler.Read.nullableVarInt = ['native', read]
  compiler.Write.nullableVarInt = ['native', write]
  compiler.SizeOf.nullableVarInt = ['native', sizeOf]
  return { installed: true }
}

module.exports = { installNullableVarInt }
