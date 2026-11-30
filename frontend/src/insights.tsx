// Portfolio conclusions shown before the detail. Everything here is derived by rules from the scores:
// no extra model call, so a recommendation can never be invented.
import type { CompareData, Dimension, DocSummary } from './types'
import { TRL_LABEL } from './components'

/** Suggested next step for a project, keyed by its weakest rubric dimension. */
export const NEXT_STEP: Record<string, string> = {
  tech_maturity: 'Ask for prototype or lab validation results before a deeper review.',
  market_potential: 'Identify concrete adopters: pilot partners or letters of intent.',
  scalability: 'Request a scale-up plan: unit costs and a deployment or manufacturing path.',
  impact_potential: 'Ask the team to quantify the societal or climate impact.',
  novelty: 'Ask for a comparison against the state of the art: what does this do that existing approaches cannot?',
  team_capability: 'Request team background, prior work and committed partners.',
  evidence_quality: 'Request peer-reviewed results or independent validation.',
}

export type Confidence = 'High' | 'Medium' | 'Low'

/** Confidence in an assessment: share of evidence quotes found in the source and dimensions without evidence. */
export function confidence(d: DocSummary): { level: Confidence; found: number; total: number; missing: number } {
  const ex = d.extraction, a = d.assessment
  const found = (ex?.grounding.found ?? 0) + (a?.grounding.found ?? 0)
  const total = (ex?.grounding.total ?? 0) + (a?.grounding.total ?? 0)
  const missing = a?.scores.filter((s) => s.insufficient_evidence).length ?? 0
  const g = total ? found / total : 1
  const level: Confidence = g < 0.8 || missing >= 3 ? 'Low' : g >= 0.95 && missing <= 1 ? 'High' : 'Medium'
  return { level, found, total, missing }
}

export function ConfidenceBadge({ doc }: { doc: DocSummary }) {
  const c = confidence(doc)
  const tip = `${c.found}/${c.total} evidence quotes found in the source · ${c.missing} dimension${c.missing === 1 ? '' : 's'} without evidence`
  return <span className={`conf conf-${c.level.toLowerCase()}`} title={tip}>{c.level} confidence</span>
}

export function Insights({ data, dims, docs }: { data: CompareData; dims: Dimension[]; docs: DocSummary[] }) {
  const rows = data.rows
  if (rows.length < 2) return null
  const name = (id: string) => dims.find((d) => d.id === id)?.name ?? id
  const byOverall = (a: typeof rows[number], b: typeof rows[number]) => Number(b.overall) - Number(a.overall)
  const top = rows[0]
  const dimScores = dims.map((d) => ({ id: d.id, v: Number(top[d.id]) }))
  const strength = [...dimScores].sort((a, b) => b.v - a.v)[0]
  const weakness = [...dimScores].sort((a, b) => a.v - b.v)[0]
  const mature = [...rows].sort((a, b) => Number(b.trl ?? 0) - Number(a.trl ?? 0) || byOverall(a, b))[0]
  const impact = [...rows].sort((a, b) => Number(b.impact_potential) - Number(a.impact_potential) || byOverall(a, b))[0]
  const gap = [...data.stats].sort((a, b) => a.mean - b.mean)[0]
  const scored = docs.filter((d) => d.assessment)
  const low = scored.filter((d) => confidence(d).level === 'Low')
  const title = (d: DocSummary) => d.extraction?.profile.title ?? d.title

  return (
    <div className="insights">
      <div className="ins-card lead">
        <span className="ins-label">Top ranked</span>
        <span className="ins-title">{top.title}</span>
        <span className="ins-num">{Number(top.overall).toFixed(2)}<small> / 5</small></span>
        <dl>
          <dt>Strongest</dt><dd>{name(strength.id)} ({strength.v}/5)</dd>
          <dt>Weakest</dt><dd>{name(weakness.id)} ({weakness.v}/5)</dd>
        </dl>
        <p className="ins-next"><b>Suggested next step:</b> {NEXT_STEP[weakness.id]}</p>
      </div>
      <div className="ins-grid">
        <div className="ins-card">
          <span className="ins-label">Most mature</span>
          <span className="ins-title sm">{mature.title}</span>
          <span className="ins-meta">TRL {mature.trl ?? '–'}{mature.trl != null && ` · ${TRL_LABEL[Number(mature.trl)]}`}</span>
        </div>
        <div className="ins-card">
          <span className="ins-label">Highest impact</span>
          <span className="ins-title sm">{impact.title}</span>
          <span className="ins-meta">Impact potential {impact.impact_potential}/5</span>
        </div>
        <div className="ins-card">
          <span className="ins-label">Portfolio gap</span>
          <span className="ins-title sm">{gap.name}</span>
          <span className="ins-meta">average {gap.mean.toFixed(1)} / 5 · {NEXT_STEP[gap.id]?.split(':')[0]}</span>
        </div>
        <div className={`ins-card ${low.length ? 'warn' : ''}`}>
          <span className="ins-label">Needs more evidence</span>
          <span className="ins-title sm">{low.length ? `${low.length} of ${scored.length} projects` : 'None'}</span>
          <span className="ins-meta">{low.length ? low.slice(0, 2).map(title).join(' · ') + (low.length > 2 ? ' …' : '') : 'All assessments have medium or high confidence'}</span>
        </div>
      </div>
      <p className="ins-foot">Rule-based summary of the scores below. Next steps come from each project's weakest dimension; no extra model call.</p>
    </div>
  )
}
