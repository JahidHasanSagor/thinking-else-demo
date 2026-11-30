import { useMemo, useRef, useState } from 'react'
import { toPng } from 'html-to-image'
import {
  CartesianGrid, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ReferenceArea,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts'
import type { CompareData, Dimension } from './types'

// Categorical palette for the six dimensions (validated: CVD-separable, fixed order).
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17']
const SURFACE = '#fbfaf7'
const AXIS = { stroke: '#cfcac0', tick: { fontSize: 11, fill: '#6b6b6b' } }

type View = 'map' | 'compare' | 'gaps'
const VIEWS: { id: View; label: string; question: string }[] = [
  { id: 'map', label: 'Portfolio map', question: 'Which projects are ready to scale?' },
  { id: 'compare', label: 'Compare projects', question: 'How do selected projects differ?' },
  { id: 'gaps', label: 'Portfolio gaps', question: 'Which dimensions does the portfolio score lowest on?' },
]

const shortName = (d: Dimension) => d.name.split(' ')[0].replace('Technology', 'Maturity').replace('Team', 'Team & IP')
const clip = (s: string, n = 34) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

function Tip({ children }: { children: React.ReactNode }) {
  return <div className="tip">{children}</div>
}

export function ChartPanel({ data, dims }: { data: CompareData; dims: Dimension[] }) {
  const [view, setView] = useState<View>('map')
  const [exporting, setExporting] = useState(false)
  const [exportErr, setExportErr] = useState<string | null>(null)
  const capture = useRef<HTMLDivElement>(null)
  const rows = data.rows
  const active = VIEWS.find((v) => v.id === view)!

  // Render the current view with a title strip and without scroll limits, snapshot it, download it.
  const downloadPng = async () => {
    setExportErr(null)
    setExporting(true)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    try {
      const url = await toPng(capture.current!, { pixelRatio: 2, backgroundColor: SURFACE, cacheBust: true })
      const a = document.createElement('a')
      a.href = url
      a.download = `${active.label.toLowerCase().replace(/\s+/g, '-')}-${new Date().toISOString().slice(0, 10)}.png`
      a.click()
    } catch (e) {
      setExportErr(`Export failed: ${(e as Error).message}`)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="panel viz">
      <div className="viz-head">
        <div className="seg" role="tablist">
          {VIEWS.map((v) => (
            <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? 'on' : ''} onClick={() => setView(v.id)}>
              {v.label}
            </button>
          ))}
        </div>
        <span className="viz-q">{active.question}</span>
        <button className="btn xs ghost viz-dl" onClick={downloadPng} disabled={exporting}>{exporting ? 'Exporting…' : '↓ Download PNG'}</button>
      </div>
      {exportErr && <div className="toast bad" style={{ margin: '10px 18px 0' }}><span className="toast-icon">!</span><div className="toast-msg">{exportErr}</div></div>}
      <div ref={capture} className={exporting ? 'viz-capture exporting' : 'viz-capture'}>
        {exporting && (
          <div className="export-title">
            <div><b>{active.label}</b><span>{active.question}</span></div>
            <small>{rows.length} projects · illustrative rubric · {new Date().toISOString().slice(0, 10)}</small>
          </div>
        )}
        {view === 'map' && <MapView rows={rows} />}
        {view === 'compare' && <CompareView rows={rows} dims={dims} />}
        {view === 'gaps' && <GapsView rows={rows} dims={dims} />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 1. Portfolio map: maturity x market, dot = project with its rank, size = overall
// ---------------------------------------------------------------------------

type Row = CompareData['rows'][number]

function MapView({ rows }: { rows: Row[] }) {
  // Identical integer scores would stack exactly; spread them in a small ring around the true point.
  const pts = useMemo(() => {
    const groups: Record<string, number> = {}
    return rows.map((r) => {
      const x = Number(r.tech_maturity), y = Number(r.market_potential)
      const k = `${x},${y}`
      const n = groups[k] = (groups[k] ?? -1) + 1
      const ang = n * 2.1 + 0.6, rad = n === 0 ? 0 : 0.3
      return { x: x + rad * Math.cos(ang), y: y + rad * Math.sin(ang), rank: Number(r.rank), title: String(r.title), overall: Number(r.overall), sx: x, sy: y }
    }).sort((a, b) => b.rank - a.rank) // draw best last so it sits on top
  }, [rows])
  const corner = (value: string, position: string) => ({ value, position, fill: '#6b6b6b', fontSize: 11, fontWeight: 600 } as never)
  return (
    <div className="viz-body">
      <div className="viz-chart">
        <ResponsiveContainer width="100%" height={360}>
          <ScatterChart margin={{ top: 8, right: 12, bottom: 30, left: 0 }}>
            <ReferenceArea x1={3} x2={5.5} y1={3} y2={5.5} fill="#cfc6f5" fillOpacity={0.4} stroke="none" label={corner('Ready to scale', 'insideTopRight')} />
            <ReferenceArea x1={0.5} x2={3} y1={3} y2={5.5} fill="none" stroke="none" label={corner('Market pull, early tech', 'insideTopLeft')} />
            <ReferenceArea x1={3} x2={5.5} y1={0.5} y2={3} fill="none" stroke="none" label={corner('Strong tech, unclear market', 'insideBottomRight')} />
            <ReferenceArea x1={0.5} x2={3} y1={0.5} y2={3} fill="none" stroke="none" label={corner('Early research', 'insideBottomLeft')} />
            <CartesianGrid stroke="#ecebe7" />
            <XAxis type="number" dataKey="x" domain={[0.5, 5.5]} ticks={[1, 2, 3, 4, 5]} {...AXIS}
              label={{ value: 'Technology maturity →', position: 'bottom', offset: 12, fill: '#3a3a3a', fontSize: 12 }} />
            <YAxis type="number" dataKey="y" domain={[0.5, 5.5]} ticks={[1, 2, 3, 4, 5]} {...AXIS} width={44}
              label={{ value: 'Market potential →', angle: -90, position: 'insideLeft', fill: '#3a3a3a', fontSize: 12, dy: 50 }} />
            <Tooltip cursor={false} content={({ payload }) => {
              const p = payload?.[0]?.payload
              return p ? <Tip><b>{p.rank}. {p.title}</b><br />maturity {p.sx} · market {p.sy} · overall {p.overall.toFixed(2)}</Tip> : null
            }} />
            <Scatter data={pts} shape={(props: { cx?: number; cy?: number; payload?: { rank: number; overall: number } }) => {
              const { cx = 0, cy = 0, payload } = props
              const r = 9 + (payload?.overall ?? 1) * 2.2
              return (
                <g>
                  <circle cx={cx} cy={cy} r={r} fill="#111" stroke={SURFACE} strokeWidth={2} />
                  <text x={cx} y={cy} dy="0.35em" textAnchor="middle" fill="#fff" fontSize={11} fontWeight={600} fontFamily="JetBrains Mono, monospace">{payload?.rank}</text>
                </g>
              )
            }} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className="viz-side">
        <p className="caption">Each dot is a project, numbered by overall rank; larger dots score higher overall. The shaded corner is the usual investor shortlist: working technology with a visible market.</p>
        <ol className="rank-key">{rows.map((r) => <li key={String(r.doc_id)}><span className="rk">{r.rank}</span>{r.title}</li>)}</ol>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3. Compare up to three projects on the six dimensions
// ---------------------------------------------------------------------------

function CompareView({ rows, dims }: { rows: Row[]; dims: Dimension[] }) {
  const ids = rows.map((r) => String(r.doc_id))
  // Three fixed colour slots: a project keeps its colour while selected, even when another is removed.
  const [slots, setSlots] = useState<(string | null)[]>([ids[0] ?? null, ids[1] ?? null, null])
  const sel = slots.filter((id): id is string => !!id && ids.includes(id))
  const slotColor = (id: string) => SERIES[Math.max(0, slots.indexOf(id))]
  const toggle = (id: string) => setSlots((s) => {
    if (s.includes(id)) return s.map((x) => (x === id ? null : x))
    const free = s.indexOf(null)
    const n = [...s]; n[free === -1 ? 0 : free] = id
    return n
  })
  const radar = dims.map((d) => {
    const o: Record<string, string | number> = { dim: shortName(d) }
    sel.forEach((id) => { o[id] = Number(rows.find((r) => String(r.doc_id) === id)?.[d.id] ?? 0) })
    return o
  })
  const title = (id: string) => String(rows.find((r) => String(r.doc_id) === id)?.title ?? id)
  const rank = (id: string) => rows.find((r) => String(r.doc_id) === id)?.rank
  return (
    <div className="viz-body">
      <div className="viz-chart">
        {sel.length === 0 ? <div className="locked">Pick up to three projects on the right.</div> : (
          <ResponsiveContainer width="100%" height={360}>
            <RadarChart data={radar} outerRadius="72%" margin={{ top: 10, right: 40, bottom: 10, left: 40 }}>
              <PolarGrid stroke="#e6e3dc" />
              <PolarAngleAxis dataKey="dim" tick={{ fontSize: 12, fill: '#3a3a3a' }} />
              <PolarRadiusAxis domain={[0, 5]} tickCount={6} tick={false} axisLine={false} />
              <Tooltip content={({ payload, label }) => payload?.length ? (
                <Tip><b>{label}</b>{payload.map((p) => <div key={String(p.dataKey)}><i className="sw" style={{ background: slotColor(String(p.dataKey)) }} />{clip(title(String(p.dataKey)), 40)}: {p.value}</div>)}</Tip>
              ) : null} />
              {sel.map((id) => (
                <Radar key={id} dataKey={id} stroke={slotColor(id)} strokeWidth={2} fill={slotColor(id)} fillOpacity={0.12} dot={{ r: 3, fill: slotColor(id) }} />
              ))}
            </RadarChart>
          </ResponsiveContainer>
        )}
      </div>
      <div className="viz-side">
        <p className="caption">Select up to three projects. The further out on an axis, the stronger the project on that dimension.</p>
        <ul className="pick">
          {rows.map((r) => {
            const id = String(r.doc_id), on = sel.includes(id)
            return (
              <li key={id}>
                <button className={on ? 'on' : ''} onClick={() => toggle(id)} aria-pressed={on}>
                  <i style={on ? { background: slotColor(id), borderColor: slotColor(id) } : undefined} />
                  <span className="rk">{rank(id)}</span>{r.title}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 4. Portfolio gaps: distribution of scores per dimension
// ---------------------------------------------------------------------------

function GapsView({ rows, dims }: { rows: Row[]; dims: Dimension[] }) {
  const n = rows.length
  const items = dims.map((d) => {
    const scores = rows.map((r) => Number(r[d.id]))
    const mean = scores.reduce((a, b) => a + b, 0) / Math.max(1, n)
    return { d, mean, strong: scores.filter((x) => x >= 4).length }
  }).sort((a, b) => a.mean - b.mean)
  const weakest = items[0]
  const level = (m: number) => (m < 2 ? 'gap' : m < 3 ? 'mid' : 'ok')
  return (
    <div className="viz-body single">
      {weakest && (
        <p className="gap-headline">
          Biggest gap: <b>{weakest.d.name}</b>, average <b>{weakest.mean.toFixed(1)}</b> out of 5 across {n} projects.
        </p>
      )}
      <div className="gaps">
        {items.map(({ d, mean, strong }) => (
          <div key={d.id} className={`gap-row ${level(mean)}`}>
            <div className="gap-name">{d.name}{level(mean) === 'gap' && <span className="gap-tag">Gap</span>}</div>
            <div className="gap-track"><i style={{ width: `${(mean / 5) * 100}%` }} /></div>
            <div className="gap-val"><b>{mean.toFixed(1)}</b> / 5</div>
            <div className="gap-note">{strong} of {n} project{n === 1 ? '' : 's'} score 4 or higher</div>
          </div>
        ))}
      </div>
      <p className="caption">Average score per rubric dimension, weakest first. A low average across the whole portfolio usually means the documents do not give evidence for it, which is a question to ask the applicants.</p>
    </div>
  )
}
