import { describe, expect, it } from 'vitest'
import { parseRoomRange } from '@/lib/rooms'

describe('parseRoomRange', () => {
  it('expands a numeric range', () => {
    expect(parseRoomRange('101-104')).toEqual(['101', '102', '103', '104'])
  })
  it('keeps a prefix and zero padding, with an en dash', () => {
    expect(parseRoomRange('B-08 – 10')).toEqual(['B-08', 'B-09', 'B-10'])
  })
  it('accepts a comma list mixed with ranges', () => {
    expect(parseRoomRange('G1, G3-G4')).toEqual(['G1', 'G3', 'G4'])
  })
  it('refuses a backwards or huge range', () => {
    expect(() => parseRoomRange('110-101')).toThrow()
    expect(() => parseRoomRange('1-5000')).toThrow()
  })
})
