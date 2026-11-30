import { useState } from 'react'
import {
  CartesianGrid, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ReferenceArea, ResponsiveContainer,
  Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis,
} from 'recharts'
import type { Claim, CompareData, Dimension, DocSummary, Grounding, Rubric, RunMeta } from './types'

const INK = '#111111'

// EU Technology Readiness Levels, short labels for display next to the number.
export const TRL_LABEL: Record<number, string> = {
  1: 'basic principles observed',
  2: 'concept formulated',
  3: 'experimental proof of concept',
  4: 'validated in lab',
  5: 'validated in relevant environment',
  6: 'demonstrated in relevant environment',
  7: 'prototype in operational environment',
  8: 'system complete and qualified',
  9: 'proven in operation',
}
const TRL_TIP = 'Technology Readiness Level, EU scale 1 (basic research) to 9 (proven in real operation)'

export function Trl({ level }: { level: number | null }) {
  if (level == null) return <span className="trl muted" title={TRL_TIP}>TRL not stated</span>
  return <span className="trl" title={TRL_TIP}><b>TRL {level}</b> · {TRL_LABEL[level]}</span>
}

// ---------------------------------------------------------------------------
// small pieces
// ---------------------------------------------------------------------------

export function MetaLine({ meta, grounding }: { meta: RunMeta; grounding: Grounding }) {
  const tokens = meta.input_tokens + meta.output_tokens
  const g = grounding.total ? grounding.found / grounding.total : 1
  return (
    <div className="meta" title="Evidence quotes found in source · latency · tokens · cost">
      <span className={g === 1 ? '' : g >= 0.8 ? 'warn' : 'bad'}>{grounding.found}/{grounding.total} quotes in source</span>
      <span>{meta.latency_s.toFixed(1)}s</span>
      <span>{tokens.toLocaleString()} tok</span>
      <span>${meta.cost_usd.toFixed(4)}</span>
      {meta.cached && <span>cached</span>}
      {meta.attempts > 1 && <span className="warn">retried</span>}
    </div>
  )
}

function Quote({ q, grounding }: { q: string; grounding?: Grounding }) {
  const c = grounding?.checks.find((x) => x.quote === q)
  const status = c?.status ?? 'exact'
  return (
    <div className={`quote ${status}`}>
      “{q}”
      {status === 'not_found' && <span className="flag">not in source · best match {c?.similarity}%</span>}
      {status === 'fuzzy' && <span className="flag">near match {c?.similarity}%</span>}
    </div>
  )
}

function Field({ label, c, g }: { label: string; c: Claim; g: Grounding }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {c.value ?? <span className="notstated">Not stated in document</span>}
        {c.evidence.map((q) => <Quote key={q} q={q} grounding={g} />)}
      </dd>
    </>
  )
}

export function Cell({ v }: { v: number | string | null }) {
  return <span className={`cell c${v}`}>{v}</span>
}

function Meter({ v }: { v: number }) {
  return <span className="meter" aria-label={`${v} of 5`}>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= v ? 'on' : ''} />)}</span>
}

/** A document that has not completed this step yet: its state and a per-row action, shown where the action happens. */
export function PendingRow({ title, running, error, verb, onAction, disabled }: {
  title: string; running: boolean; error?: string; verb: 'Extract' | 'Score'; onAction: () => void; disabled: boolean
}) {
  return (
    <div className={`row pending ${running ? 'running' : ''}`}>
      <div className="row-head static">
        <span className="chev">{running ? <span className="spinner" /> : error ? <span className="dot-err">!</span> : <span className="dot-wait" />}</span>
        <div>
          <div className="row-title">{title}</div>
          <div className="row-sub">
            {running ? (verb === 'Extract' ? 'Extracting profile with the model…' : 'Scoring against the rubric…')
              : error ? <span className="err-text">{error}</span>
              : verb === 'Extract' ? 'Waiting to be extracted' : 'Waiting to be scored'}
          </div>
        </div>
        {running ? <div className="progress"><i /></div>
          : error ? <button className="btn xs ghost" disabled={disabled} onClick={onAction}>Retry</button>
          : <span className="queued">queued</span>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 02 profiles
// ---------------------------------------------------------------------------

export function ProfileRow({ doc, onRerun, busy }: { doc: DocSummary; onRerun: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const ex = doc.extraction!
  const p = ex.profile
  const g = ex.grounding
  return (
    <div className={`row ${open ? 'open' : ''}`}>
      <div className="row-head" onClick={() => setOpen(!open)}>
        <span className="chev">{busy ? <span className="spinner" /> : open ? '−' : '+'}</span>
        <div>
          <div className="row-title">{p.title}</div>
          <div className="row-sub">{p.research_field} · <Trl level={p.trl.level} /></div>
        </div>
        <MetaLine meta={ex.meta} grounding={g} />
      </div>
      {open && (
        <div className="row-body">
          <dl className="fields">
            <Field label="Problem" c={p.problem} g={g} />
            <Field label="Solution" c={p.solution} g={g} />
            <dt>Readiness</dt>
            <dd>
              <Trl level={p.trl.level} />. {p.trl.justification}
              {p.trl.evidence.map((q) => <Quote key={q} q={q} grounding={g} />)}
            </dd>
            <Field label="Markets" c={p.target_markets} g={g} />
            <Field label="Customers" c={p.potential_customers} g={g} />
            <Field label="Team" c={p.team_signals} g={g} />
            <Field label="IP" c={p.ip_signals} g={g} />
            <Field label="Funding" c={p.funding_signals} g={g} />
            <Field label="Impact" c={p.societal_impact} g={g} />
            <dt>SDGs</dt>
            <dd>{p.sdgs.length ? p.sdgs.map((s) => <span key={s.sdg} className="sdg">SDG {s.sdg} {s.name}</span>) : <span className="notstated">None linked</span>}</dd>
            <dt>Key risks</dt>
            <dd><ul>{p.key_risks.map((r) => <li key={r}>{r}</li>)}</ul></dd>
            <dt>Open questions</dt>
            <dd><ul>{p.open_questions.map((r) => <li key={r}>{r}</li>)}</ul></dd>
          </dl>
          <p><button className="text-btn" disabled={busy} onClick={onRerun}>Re-run extraction (bypass cache)</button></p>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 03 scores
// ---------------------------------------------------------------------------

export function RubricPanel({ rubric }: { rubric: Rubric }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rubric-toggle">
      <button className="text-btn" onClick={() => setOpen(!open)}>
        {open ? 'Hide' : 'Show'} the rubric v{rubric.version} (config/rubric.yaml)
      </button>
      {open && (
        <div className="rubric">
          <table>
            <thead><tr><th>Dimension</th><th className="num">Weight</th><th>Question</th><th>1</th><th>3</th><th>5</th></tr></thead>
            <tbody>
              {rubric.dimensions.map((d) => (
                <tr key={d.id}>
                  <td><b>{d.name}</b></td><td className="num">{Math.round(d.weight * 100)}%</td><td>{d.question}</td>
                  <td>{d.anchors['1']}</td><td>{d.anchors['3']}</td><td>{d.anchors['5']}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note"><b>Missing evidence:</b> {rubric.missing_evidence_rule}</p>
        </div>
      )}
    </div>
  )
}

export function ScoreRow({ doc, dims, onRerun, busy }: { doc: DocSummary; dims: Dimension[]; onRerun: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const a = doc.assessment!
  const name = (id: string) => dims.find((d) => d.id === id)?.name ?? id
  // Short axis labels so they fit around the small chart; full names are in the table below.
  const short = (n: string) => n.split(' ')[0].replace('Technology', 'Maturity').replace('Team', 'Team & IP')
  const radar = a.scores.map((s) => ({ dim: short(name(s.dimension_id)), score: s.score }))
  return (
    <div className={`row ${open ? 'open' : ''}`}>
      <div className="row-head with-score" onClick={() => setOpen(!open)}>
        <span className="chev">{busy ? <span className="spinner" /> : open ? '−' : '+'}</span>
        <div className="overall">{a.overall.toFixed(2)}</div>
        <div>
          <div className="row-title">{doc.extraction?.profile.title ?? doc.title}</div>
          <div className="chips">
            {a.scores.map((s) => <span key={s.dimension_id} title={name(s.dimension_id)}><Cell v={s.score} /></span>)}
          </div>
        </div>
        <MetaLine meta={a.meta} grounding={a.grounding} />
      </div>
      {open && (
        <div className="row-body">
          <div className="score-top">
            <div>
              <div className="eyebrow">Assessment summary</div>
              <p className="summary">{a.summary}</p>
              {doc.extraction && <p className="trl-line"><Trl level={doc.extraction.profile.trl.level} /></p>}
            </div>
            <div className="radar-sm">
              <ResponsiveContainer width="100%" height={210}>
                <RadarChart data={radar} outerRadius="70%" margin={{ top: 4, right: 30, bottom: 4, left: 30 }}>
                  <PolarGrid stroke="#e6e3dc" />
                  <PolarAngleAxis dataKey="dim" tick={{ fontSize: 10.5, fill: '#3a3a3a' }} />
                  <PolarRadiusAxis domain={[0, 5]} tickCount={6} tick={false} axisLine={false} />
                  <Radar dataKey="score" stroke="#4a3ab0" strokeWidth={1.75} fill="#9483dc" fillOpacity={0.22} />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <table className="dimtable">
            <thead><tr><th>Dimension</th><th>Score</th><th>Rationale and evidence</th></tr></thead>
            <tbody>
              {a.scores.map((s) => (
                <tr key={s.dimension_id}>
                  <td><span className="dname">{name(s.dimension_id)}</span>{s.insufficient_evidence && <span className="flag">Insufficient evidence</span>}</td>
                  <td className="scorecol"><Meter v={s.score} /> {s.score}</td>
                  <td>
                    <div className="rationale">{s.rationale}</div>
                    {s.evidence.map((q) => <Quote key={q} q={q} grounding={a.grounding} />)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p><button className="text-btn" disabled={busy} onClick={onRerun}>Re-run scoring (bypass cache)</button></p>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 04 portfolio
// ---------------------------------------------------------------------------

export function Portfolio({ data, dims }: { data: CompareData; dims: Dimension[] }) {
  // Integer scores overlap on the map; a small deterministic offset separates them.
  const pts = data.rows.map((r, i) => ({
    x: Number(r.tech_maturity) + ((i % 3) - 1) * 0.09,
    y: Number(r.market_potential) + ((Math.floor(i / 3) % 3) - 1) * 0.09,
    z: Number(r.overall),
    rank: r.rank,
    title: String(r.title),
  }))
  return (
    <>
      <div className="panel table-wrap">
        <table className="compare">
          <thead>
            <tr>
              <th>#</th><th>Project</th><th className="num" title={TRL_TIP}>TRL</th><th className="num">Overall</th>
              {dims.map((d) => <th key={d.id} title={d.question}>{d.name}</th>)}
              <th className="num" title="Share of evidence quotes found in the source text">In source</th>
              <th className="num">Cost</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={String(r.doc_id)}>
                <td className="rank">{r.rank}</td>
                <td className="proj">{r.title}</td>
                <td className="num" title={r.trl != null ? `TRL ${r.trl}: ${TRL_LABEL[Number(r.trl)]}` : ''}>{r.trl ?? '–'}</td>
                <td className="num ov">{Number(r.overall).toFixed(2)}</td>
                {dims.map((d) => <td key={d.id}><Cell v={r[d.id]} /></td>)}
                <td className="num">{r.grounding_rate == null ? '–' : `${Math.round(Number(r.grounding_rate) * 100)}%`}</td>
                <td className="num">${Number(r.cost_usd).toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td /><td>Portfolio mean</td><td /><td />
              {data.stats.map((s) => <td key={s.id}>{s.mean.toFixed(1)}</td>)}
              <td /><td />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="panel panel-pad figure">
        <div>
          <h3>Maturity against market potential</h3>
          <ResponsiveContainer width="100%" height={340}>
            <ScatterChart margin={{ top: 10, right: 16, bottom: 34, left: 4 }}>
              <ReferenceArea x1={3} x2={5.5} y1={3} y2={5.5} fill="#cfc6f5" fillOpacity={0.35} stroke="none" />
              <CartesianGrid stroke="#ecebe7" />
              <XAxis type="number" dataKey="x" domain={[0.5, 5.5]} ticks={[1, 2, 3, 4, 5]} stroke="#111"
                label={{ value: 'Technology maturity', position: 'bottom', offset: 14, fill: '#3a3a3a', fontSize: 12 }} />
              <YAxis type="number" dataKey="y" domain={[0.5, 5.5]} ticks={[1, 2, 3, 4, 5]} stroke="#111"
                label={{ value: 'Market potential', angle: -90, position: 'insideLeft', fill: '#3a3a3a', fontSize: 12 }} />
              <ZAxis type="number" dataKey="z" range={[50, 420]} />
              <Tooltip cursor={false} content={({ payload }) => payload?.[0] ? (
                <div className="tip"><b>{payload[0].payload.rank}. {payload[0].payload.title}</b><br />overall {payload[0].payload.z.toFixed(2)}</div>
              ) : null} />
              <Scatter data={pts} fill={INK} fillOpacity={0.75} />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <div>
          <p className="caption">
            Each mark is one project; area scales with the weighted overall score. The shaded quadrant holds projects that are both
            technically mature and have a demonstrated market, the usual shortlist for an investor.
          </p>
          <ol>{data.rows.slice(0, 3).map((r) => <li key={String(r.doc_id)}>{r.title}</li>)}</ol>
        </div>
      </div>
    </>
  )
}
