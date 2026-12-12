/** Expands "101-140", "B-08 – 10" or "G1, G3-G4" into room numbers. */
export function parseRoomRange(input: string): string[] {
  const out: string[] = []
  for (const part of input.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(.*?)(\d+)\s*[-–]\s*(?:\1)?(\d+)$/)
    if (!m) { out.push(part); continue }
    const [, prefix, from, to] = m
    const a = Number(from), b = Number(to)
    if (b < a) throw new Error(`"${part}" runs backwards`)
    if (b - a >= 500) throw new Error(`"${part}" is more than 500 rooms`)
    for (let n = a; n <= b; n++) out.push(prefix + String(n).padStart(from.length, '0'))
  }
  return out
}
