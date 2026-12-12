const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

const upTo99 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`)
const upTo999 = (n: number) =>
  [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', upTo99(n % 100)].filter(Boolean).join(' ')

/** Whole number in the Indian system: crore, lakh, thousand. */
function inWords(n: number): string {
  if (n === 0) return 'Zero'
  const parts: string[] = []
  const crore = Math.floor(n / 1e7)
  if (crore) parts.push(`${inWords(crore)} Crore`)
  const lakh = Math.floor((n % 1e7) / 1e5)
  if (lakh) parts.push(`${upTo99(lakh)} Lakh`)
  const thousand = Math.floor((n % 1e5) / 1e3)
  if (thousand) parts.push(`${upTo99(thousand)} Thousand`)
  if (n % 1000) parts.push(upTo999(n % 1000))
  return parts.join(' ')
}

/** "Rupees Twelve Thousand Five Hundred and Paise Fifty Only", as written on an Indian cheque. */
export function rupeesInWords(amount: number) {
  const paise = Math.round(amount * 100)
  const r = Math.floor(paise / 100), p = paise % 100
  return `Rupees ${inWords(r)}${p ? ` and Paise ${upTo99(p)}` : ''} Only`
}
