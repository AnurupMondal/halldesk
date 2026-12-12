import { expect, it } from 'vitest'
import { rupeesInWords } from '@/lib/words'

it('writes amounts the way an Indian cheque does', () => {
  expect(rupeesInWords(0)).toBe('Rupees Zero Only')
  expect(rupeesInWords(12500)).toBe('Rupees Twelve Thousand Five Hundred Only')
  expect(rupeesInWords(101)).toBe('Rupees One Hundred One Only')
  expect(rupeesInWords(250075.5)).toBe('Rupees Two Lakh Fifty Thousand Seventy Five and Paise Fifty Only')
  expect(rupeesInWords(31500000)).toBe('Rupees Three Crore Fifteen Lakh Only')
  expect(rupeesInWords(19.99)).toBe('Rupees Nineteen and Paise Ninety Nine Only')
})
