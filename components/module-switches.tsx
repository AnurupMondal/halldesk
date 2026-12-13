'use client'

import { useState } from 'react'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { MODULES, withRequirements } from '@/lib/modules'

/** One switch per module. Switching one on also switches on what it needs; core cannot be switched off. */
export function ModuleSwitches({ initial }: { initial: string[] }) {
  const [on, setOn] = useState(() => new Set<string>(withRequirements(initial)))
  const toggle = (key: string, value: boolean) =>
    setOn((prev) => {
      const next = new Set(prev)
      if (value) next.add(key)
      else next.delete(key)
      return new Set(withRequirements([...next]))
    })

  return (
    <ul className="grid">
      {MODULES.map((m) => {
        const core = 'core' in m && m.core
        const needs = m.requires.length ? `Needs ${m.requires.map((r) => MODULES.find((x) => x.key === r)!.name).join(' and ')}.` : ''
        return (
          <li key={m.key} className="border-t border-[var(--rule)] py-4">
            {/* The label names the switch for screen readers (the kit's Switch takes no aria-label) and makes the row clickable. */}
            <label className={`flex items-center justify-between gap-6 ${core ? '' : 'cursor-pointer'}`}>
              <span>
                <span className="block font-medium">{m.name}{!m.ready && <span className="mono-label ml-2">arrives in a later update</span>}</span>
                <span className="block text-sm text-[var(--muted-ink)]">{m.description} {needs}</span>
              </span>
              <Switch label="" checked={on.has(m.key)} disabled={core} color="#3d3df5" onChange={(v) => toggle(m.key, v)} />
            </label>
            {on.has(m.key) && <input type="hidden" name={`m_${m.key}`} value="on" />}
          </li>
        )
      })}
    </ul>
  )
}
