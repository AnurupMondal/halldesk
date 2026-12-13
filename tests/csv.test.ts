import { describe, expect, it } from 'vitest'
import { parseCsv, toCsv } from '@/lib/csv'

describe('parseCsv', () => {
  it('reads quoted commas, doubled quotes and line breaks inside quotes', () => {
    const text = 'Name,Permanent Address\n"Priya Nair","12 MG Road, Kochi"\n"A ""B"" C","line one\nline two"\n'
    expect(parseCsv(text)).toEqual([
      { name: 'Priya Nair', 'permanent address': '12 MG Road, Kochi' },
      { name: 'A "B" C', 'permanent address': 'line one\nline two' },
    ])
  })

  it('handles Windows line endings, blank lines and short rows', () => {
    expect(parseCsv('hall,room,type\r\nNilgiri,101,twin\r\n\r\nNilgiri,102\r\n')).toEqual([
      { hall: 'Nilgiri', room: '101', type: 'twin' },
      { hall: 'Nilgiri', room: '102', type: '' },
    ])
  })

  it('trims cells and skips a byte-order mark', () => {
    expect(parseCsv('﻿ hall , room \n Nilgiri , 7 ')).toEqual([{ hall: 'Nilgiri', room: '7' }])
  })

  it('returns nothing for an empty file', () => {
    expect(parseCsv('')).toEqual([])
  })
})

describe('toCsv', () => {
  it('quotes, escapes and defuses formulas', () => {
    expect(toCsv([['a,b', 'say "hi"', 12.5, null], ['=SUM(A1)', '-3', '@x', 'plain']]))
      .toBe(`"a,b","say ""hi""",12.5,\r\n'=SUM(A1),'-3,'@x,plain\r\n`)
  })
})
