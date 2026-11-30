import { useMemo, useState } from 'react'
import {
  Bar, BarChart, CartesianGrid, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ReferenceArea,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts'
import type { CompareData, Dimension } from './types'

// Categorical palette for the six dimensions (validated: CVD-separable, fixed order).
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17']
// Ordinal ramp for scores 1..5 (validated: one hue, light to dark, light end clears the surface).
const ORDINAL = ['#ada0ea', '#8a78d8', '#6a58c8', '#4a3ab0', '#2c1f78']
const SURFACE = '#fbfaf7'
const AXIS = { stroke: '#cfcac0', tick: { fontSize: 11, fill: '#6b6b6b' } }

type View = 'map' | 'breakdown' | 'compare' | 'gaps'
const VIEWS: { id: View; label: string; question: string }[] = [
  { id: 'map', label: 'Portfolio map', question: 'Which projects are ready to scale?' },
  { id: 'breakdown', label: 'Score breakdown', question: 'Why does each project rank where it does?' },
  { id: 'compare', label: 'Compare projects', question: 'How do selected projects differ?' },
  { id: 'gaps', label: 'Portfolio gaps', question: 'Where is the portfolio weak as a whole?' },
]

const shortName = (d: Dimension) => d.name.split(' ')[0].replace('Technology', 'Maturity').replace('Team', 'Team & IP')
const clip = (s: string, n = 34) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="viz-legend">
      {items.map((i) => <span key={i.label}><i style={{ background: i.color }} />{i.label}</span>)}
    </div>
  )
}

function Tip({ children }: { children: React.ReactNode }) {
  return <div className="tip">{children}</div>
}

export function ChartPanel({ data, dims }: { data: CompareData; dims: Dimension[] }) {
  const [view, setView] = useState<View>('map')
  const rows = data.rows
  const active = VIEWS.find((v) => v.id === view)!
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
      </div>
      {view === 'map' && <MapView rows={rows} />}
      {view === 'breakdown' && <BreakdownView rows={rows} dims={dims} />}
      {view === 'compare' && <CompareView rows={rows} dims={dims} />}
      {view === 'gaps' && <GapsView rows={rows} dims={dims} data={data} />}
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
// 2. Score breakdown: overall = sum(weight x score), stacked by dimension
// ---------------------------------------------------------------------------

function BreakdownView({ rows, dims }: { rows: Row[]; dims: Dimension[] }) {
  // Hover a legend item or a segment to follow one dimension across the portfolio.
  const [focus, setFocus] = useState<string | null>(null)
  const [hover, setHover] = useState<{ row: string; dim: string } | null>(null)
  const MAX = 5
  return (
    <div className="viz-body single">
      <div className="viz-legend interactive" onMouseLeave={() => setFocus(null)}>
        {dims.map((d, i) => (
          <button key={d.id} className={focus && focus !== d.id ? 'dim' : ''} onMouseEnter={() => setFocus(d.id)} onFocus={() => setFocus(d.id)} onBlur={() => setFocus(null)}>
            <i style={{ background: SERIES[i] }} />{d.name} <span className="w">{Math.round(d.weight * 100)}%</span>
          </button>
        ))}
      </div>
      <div className="bd" onMouseLeave={() => { setFocus(null); setHover(null) }}>
        {rows.map((r) => {
          const id = String(r.doc_id)
          return (
            <div key={id} className="bd-row">
              <div className="bd-label">
                <span className="rk">{r.rank}</span>
                <span className="bd-title" title={String(r.title)}>{String(r.title)}</span>
                <span className="bd-total">{Number(r.overall).toFixed(2)}</span>
              </div>
              <div className="bd-track">
                {dims.map((d, i) => {
                  const score = Number(r[d.id]), part = score * d.weight
                  const on = hover?.row === id && hover.dim === d.id
                  return (
                    <span key={d.id}
                      className={`bd-seg ${focus && focus !== d.id ? 'dim' : ''}`}
                      style={{ width: `${(part / MAX) * 100}%`, background: SERIES[i] }}
                      onMouseEnter={() => { setFocus(d.id); setHover({ row: id, dim: d.id }) }}>
                      {on && <span className="bd-tip"><b>{d.name}</b><br />{score} × {d.weight} = {part.toFixed(2)}</span>}
                    </span>
                  )
                })}
              </div>
            </div>
          )
        })}
        <div className="bd-scale"><span /><div>{[0, 1, 2, 3, 4, 5].map((t) => <i key={t} style={{ left: `${t * 20}%` }}>{t}</i>)}</div></div>
      </div>
      <p className="caption">Each bar is the overall score (max 5) split into what each dimension contributed: score × weight. Change a weight in <code>config/rubric.yaml</code> and the bars and the ranking change with no new model call.</p>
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

function GapsView({ rows, dims, data }: { rows: Row[]; dims: Dimension[]; data: CompareData }) {
  const bars = dims.map((d) => {
    const o: Record<string, number | string> = { name: d.name, mean: data.stats.find((s) => s.id === d.id)?.mean ?? 0 }
    for (let s = 1; s <= 5; s++) o[`s${s}`] = rows.filter((r) => Number(r[d.id]) === s).length
    return o
  })
  const sorted = [...data.stats].sort((a, b) => a.mean - b.mean)
  const weakest = sorted[0], strongest = sorted[sorted.length - 1]
  return (
    <div className="viz-body">
      <div className="viz-chart">
        <Legend items={ORDINAL.map((c, i) => ({ label: `Score ${i + 1}`, color: c }))} />
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={bars} layout="vertical" margin={{ top: 4, right: 20, bottom: 20, left: 0 }} barCategoryGap={8}>
            <CartesianGrid stroke="#ecebe7" horizontal={false} />
            <XAxis type="number" domain={[0, rows.length]} allowDecimals={false} {...AXIS}
              label={{ value: 'Number of projects', position: 'bottom', offset: 4, fill: '#3a3a3a', fontSize: 12 }} />
            <YAxis type="category" dataKey="name" width={170} {...AXIS} tick={{ fontSize: 12, fill: '#111' }} />
            <Tooltip cursor={{ fill: 'rgba(74,58,176,.06)' }} content={({ payload }) => {
              const p = payload?.[0]?.payload
              return p ? <Tip><b>{p.name}</b> · mean {Number(p.mean).toFixed(1)}{[1, 2, 3, 4, 5].map((s) => <div key={s}><i className="sw" style={{ background: ORDINAL[s - 1] }} />score {s}: {p[`s${s}`]} project{p[`s${s}`] === 1 ? '' : 's'}</div>)}</Tip> : null
            }} />
            {ORDINAL.map((c, i) => (
              <Bar key={i} dataKey={`s${i + 1}`} stackId="d" fill={c} stroke={SURFACE} strokeWidth={2} radius={i === 4 ? [0, 4, 4, 0] : 0} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="viz-side">
        <div className="stat">
          <span className="stat-label">Weakest dimension</span>
          <span className="stat-value">{weakest?.name}</span>
          <span className="stat-sub">portfolio mean {weakest?.mean.toFixed(1)} / 5</span>
        </div>
        <div className="stat">
          <span className="stat-label">Strongest dimension</span>
          <span className="stat-value">{strongest?.name}</span>
          <span className="stat-sub">portfolio mean {strongest?.mean.toFixed(1)} / 5</span>
        </div>
        <p className="caption">Dark bars are strong scores, light bars weak ones. A dimension that is light across the board points to what the whole portfolio, or the documents describing it, is missing.</p>
      </div>
    </div>
  )
}
