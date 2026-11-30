import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { api, pool } from './api'
import { PendingRow, Portfolio, ProfileRow, RubricPanel, ScoreRow } from './components'
import type { CompareData, DocSummary, Rubric, Status } from './types'

type Busy = Record<string, 'extract' | 'assess' | undefined>

const STEPS = [
  { id: 'documents', title: 'Ingest' },
  { id: 'profiles', title: 'Extract' },
  { id: 'scores', title: 'Assess' },
  { id: 'portfolio', title: 'Compare' },
  { id: 'export', title: 'Report' },
]

/** Title to show for a document: the project name the model extracted, else the upload's name. */
const displayTitle = (d: DocSummary) => d.extraction?.profile.title ?? d.title

function LockIcon() {
  return (
    <svg width="10" height="11" viewBox="0 0 10 11" aria-hidden>
      <rect x="1" y="5" width="8" height="6" rx="1" fill="currentColor" />
      <path d="M3 5V3.5a2 2 0 0 1 4 0V5" stroke="currentColor" strokeWidth="1.4" fill="none" />
    </svg>
  )
}

export default function App() {
  const [status, setStatus] = useState<Status | null>(null)
  const [rubric, setRubric] = useState<Rubric | null>(null)
  const [docs, setDocs] = useState<DocSummary[]>([])
  const [compare, setCompare] = useState<CompareData | null>(null)
  const [busy, setBusy] = useState<Busy>({})
  const [errors, setErrors] = useState<Record<string, { step: 'extract' | 'assess'; msg: string }>>({})
  const [notice, setNotice] = useState<{ key: number; added: number; skipped: number; errors: string[] } | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteTitle, setPasteTitle] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [backendDown, setBackendDown] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [active, setActive] = useState<string>('documents')
  const [maint, setMaint] = useState<{ documents: number; outdated_assessments: number; cached_calls: number } | null>(null)
  const [maintMsg, setMaintMsg] = useState<string | null>(null)
  const [usage, setUsage] = useState<{ calls: number; cost_usd: number; input_tokens: number; output_tokens: number; since: string | null } | null>(null)

  const refresh = useCallback(async () => {
    setDocs(await api.documents())
    setCompare(await api.compare())
    setMaint(await api.maintenance())
    setUsage(await api.usage())
  }, [])

  // Footer workspace actions. Each asks for confirmation; none can be undone.
  const maintain = async (label: string, question: string, fn: () => Promise<{ deleted: number }>, unit: string) => {
    if (!window.confirm(question)) return
    try {
      const r = await fn()
      setMaintMsg(`${label}: ${r.deleted} ${unit} removed.`)
      setCollapsed({})
      await refresh()
    } catch (e) {
      setMaintMsg(`${label} failed: ${(e as Error).message}`)
    }
    setTimeout(() => setMaintMsg(null), 5000)
  }

  useEffect(() => {
    Promise.all([api.status(), api.rubric()])
      .then(([s, r]) => { setStatus(s); setRubric(r); return refresh() })
      .catch(() => setBackendDown(true))
    const onScroll = () => {
      setScrolled(window.scrollY > 8)
      // Scroll-spy: the step whose top has passed 40% of the viewport is the one being read.
      const line = window.innerHeight * 0.4
      let cur = STEPS[0].id
      for (const st of STEPS) {
        const el = document.getElementById(st.id)
        if (el && el.getBoundingClientRect().top <= line) cur = st.id
      }
      setActive(cur)
    }
    window.addEventListener('scroll', onScroll)
    return () => window.removeEventListener('scroll', onScroll)
  }, [refresh])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(t)
  }, [notice])

  const updateDoc = (d: DocSummary) => setDocs((prev) => prev.map((x) => (x.id === d.id ? d : x)))

  const addResult = async (p: Promise<{ added: string[]; errors: string[] }>) => {
    try {
      const before = new Set(docs.map((d) => d.id))
      const r = await p
      const fresh = r.added.filter((id) => !before.has(id)).length
      setNotice({ key: Date.now(), added: fresh, skipped: r.added.length - fresh, errors: r.errors })
    } catch (e) {
      setNotice({ key: Date.now(), added: 0, skipped: 0, errors: [(e as Error).message] })
    }
    await refresh()
  }

  // One step for one document. Errors are kept per document and shown in that step's list.
  const runStep = async (id: string, step: 'extract' | 'assess', bypassCache = false) => {
    setBusy((b) => ({ ...b, [id]: step }))
    setErrors((e) => { const n = { ...e }; delete n[id]; return n })
    try {
      updateDoc(await (step === 'extract' ? api.extract(id, bypassCache) : api.assess(id, bypassCache)))
    } catch (e) {
      setErrors((x) => ({ ...x, [id]: { step, msg: (e as Error).message } }))
    } finally {
      setBusy((b) => ({ ...b, [id]: undefined }))
      api.usage().then(setUsage).catch(() => {})
    }
  }

  // Works on the server's current state, so "extract then score" in one go sees fresh results.
  const runAll = async (step: 'extract' | 'assess') => {
    const latest = await api.documents()
    setDocs(latest)
    const todo = latest.filter((d) => (step === 'extract' ? !d.extraction : d.extraction && !d.assessment))
    await pool(todo.map((d) => d.id), 4, (id) => runStep(id, step))
    setCompare(await api.compare())
  }

  const extracted = docs.filter((d) => d.extraction)
  const assessed = docs.filter((d) => d.assessment)
  const notExtracted = docs.filter((d) => !d.extraction)
  const notScored = extracted.filter((d) => !d.assessment)
  const working = Object.values(busy).filter(Boolean).length
  const pipelinePct = docs.length ? Math.round(((docs.length + extracted.length + assessed.length) / (docs.length * 3)) * 100) : 0
  const extracting = Object.values(busy).filter((b) => b === 'extract').length
  const scoring = Object.values(busy).filter((b) => b === 'assess').length
  // A step ticks only when every document has passed it.
  const allExtracted = docs.length > 0 && extracted.length === docs.length
  const allScored = allExtracted && assessed.length === docs.length
  const stepDone = [docs.length > 0, allExtracted, allScored, allScored && assessed.length > 1, allScored]
  // Pre-run estimate. Uses averages from documents already processed in this workspace when there are any,
  // otherwise typical values for this pipeline. Requests run 4 at a time.
  const estimate = (step: 'extract' | 'assess', todo: DocSummary[]) => {
    if (!status || todo.length === 0) return null
    const done = docs.map((d) => (step === 'extract' ? d.extraction : d.assessment)).filter((r) => r && !r.meta.cached && r.meta.model === status.model)
    const avg = (f: (m: NonNullable<typeof done[number]>['meta']) => number, dflt: number) =>
      done.length ? done.reduce((s, r) => s + f(r!.meta), 0) / done.length : dflt
    const overhead = step === 'extract' ? 2500 : 5000
    const inTok = todo.reduce((s, d) => s + overhead + (step === 'extract' ? d.chars / 4 : 0), 0)
    const outTok = todo.length * avg((m) => m.output_tokens, step === 'extract' ? 2000 : 2500)
    const cost = (inTok * status.pricing.input + outTok * status.pricing.output) / 1e6
    const secs = Math.ceil(todo.length / 4) * avg((m) => m.latency_s, status.provider === 'fake' ? 0.1 : step === 'extract' ? 25 : 30)
    const time = secs < 60 ? `~${Math.max(1, Math.round(secs))} s` : `~${Math.round(secs / 60)} min`
    return `${time} · ≈ $${cost.toFixed(cost < 0.1 ? 3 : 2)}`
  }
  const stepLocked = [false, docs.length === 0, extracted.length === 0, assessed.length < 2, assessed.length === 0]
  const doneCount = stepDone.filter(Boolean).length
  const stepState = [
    docs.length ? `${docs.length} loaded` : 'not started',
    docs.length ? `${extracted.length} of ${docs.length} profiled` : 'waiting for documents',
    extracted.length ? `${assessed.length} of ${extracted.length} scored` : 'waiting for profiles',
    assessed.length > 1 ? `${assessed.length} ranked` : 'needs 2 scored projects',
    assessed.length ? `${assessed.length} reports ready` : 'nothing to export yet',
  ]

  if (backendDown) {
    return (
      <div className="wrap backend-down">
        <div className="eyebrow">Connection</div>
        <h2>Backend not reachable</h2>
        <p>The API on port 8000 did not answer. Start everything with <code>./dev.sh</code> from the project folder.</p>
      </div>
    )
  }

  const conn = !status ? null : status.provider === 'fake'
    ? <><span className="dot warn" />offline mode</>
    : status.has_key ? <><span className="dot ok" />{status.model}</> : <><span className="dot bad" />no API key</>

  /** One pipeline step as a collapsible card. */
  const Step = ({ i, heading, desc, src, children }: { i: number; heading: string; desc: string; src: string; children: ReactNode }) => {
    const id = STEPS[i].id
    const isCollapsed = !!collapsed[id]
    return (
      <section className={`step ${isCollapsed ? 'collapsed' : ''} ${stepDone[i] ? 'is-done' : ''} ${stepLocked[i] ? 'is-locked' : ''}`} id={id}>
        <div className="sec-head">
          <div className="eyebrow-row">
            <span className={`badge ${stepDone[i] ? 'done' : ''}`}>{stepDone[i] ? '✓' : `0${i + 1}`}</span>
            <span className="eyebrow">Step 0{i + 1} · {STEPS[i].title}</span>
            <span className={`chip ${stepDone[i] ? 'done' : ''}`}>{stepState[i]}</span>
            <button className="collapse-btn" onClick={() => setCollapsed((c) => ({ ...c, [id]: !c[id] }))}
              aria-expanded={!isCollapsed}>{isCollapsed ? 'Expand +' : 'Collapse −'}</button>
          </div>
          {!isCollapsed && (
            <div className="sec-title">
              <h2>{heading}</h2>
              <p className="desc">{desc}<span className="src">{src}</span></p>
            </div>
          )}
        </div>
        {!isCollapsed && children}
      </section>
    )
  }

  /** Progress strip for a processing step: bar, count, and a nudge to the next step when done. */
  const Progress = ({ done, total, running, verb, next }: { done: number; total: number; running: number; verb: string; next?: { id: string; label: string } }) => {
    const pct = total ? Math.round((done / total) * 100) : 0
    const complete = total > 0 && done === total
    return (
      <div className={`progress-strip ${complete ? 'complete' : ''}`}>
        <div className="pbar"><i style={{ width: `${pct}%` }} />{running > 0 && <b className="pbar-run" />}</div>
        <span className="pcount"><b>{done}</b>/{total} {verb} · {pct}%{running > 0 && <em> · {running} running</em>}</span>
        {complete && next && <a className="next-link" href={`#${next.id}`}>Continue to {next.label} →</a>}
      </div>
    )
  }

  return (
    <>
      <div className={`topbar ${scrolled ? 'scrolled' : ''}`}>
        <div className="wrap">
          <a href="#documents" className="wordmark">Else Thinking<small>Interview demo · Data &amp; AI trainee</small></a>
          <nav className="topnav stepper" aria-label="Pipeline steps">
            {STEPS.map((st, i) => {
              const state = stepDone[i] ? 'done' : stepLocked[i] ? 'lock' : 'open'
              return (
                <a key={st.id} href={`#${st.id}`} className={`st ${state} ${active === st.id ? 'active' : ''}`}
                  title={`${st.title}: ${stepState[i]}`} aria-current={active === st.id ? 'step' : undefined}>
                  {i > 0 && <span className={`link ${stepDone[i - 1] ? 'filled' : ''}`} aria-hidden />}
                  <span className="st-badge">{state === 'done' ? '✓' : state === 'lock' ? <LockIcon /> : i + 1}</span>
                  <span className="st-label">{st.title}</span>
                </a>
              )
            })}
          </nav>
          <div className={`ring ${doneCount === 5 ? 'full' : ''}`} title={`${doneCount} of 5 steps complete · pipeline ${pipelinePct}%`}>
            <svg viewBox="0 0 36 36" aria-hidden>
              <circle cx="18" cy="18" r="15" className="ring-bg" />
              <circle cx="18" cy="18" r="15" className="ring-fg" style={{ strokeDasharray: `${(pipelinePct / 100) * 94.25} 94.25` }} />
            </svg>
            <span>{doneCount === 5 ? '★' : `${doneCount}/5`}</span>
          </div>
          <div className="conn">{conn}{status && usage && (
            <span className="spend" title={`Total API spend in this app: ${usage.calls} calls, ${(usage.input_tokens + usage.output_tokens).toLocaleString()} tokens${usage.since ? ` since ${usage.since.slice(0, 16)} UTC` : ''}. Estimated from token counts × list price; never reset by clearing the cache or workspace. Billing: console.anthropic.com`}>
              {' · '}spent ${usage.cost_usd.toFixed(2)}{working > 0 && ` · ${working} running`}
            </span>
          )}</div>
        </div>
        <div className="pipeline-bar" title={`Pipeline ${pipelinePct}% complete`}><i style={{ width: `${pipelinePct}%` }} /></div>
      </div>

      <main className="wrap">
        {/* 01 INGEST: only adds documents. Processing status lives in the steps that do the processing. */}
        {Step({
          i: 0, heading: 'Bring in the documents.', src: 'ingest.py · pdfplumber',
          desc: 'Abstracts, grant summaries or pitch decks. PDFs are converted to text; each document is identified by a hash of its content so it is never stored twice.',
          children: (
            <>
              <div className="panel">
                <div className="ingest-bar">
                  <label
                    className={`drop ${dragOver ? 'over' : ''}`}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) addResult(api.upload(e.dataTransfer.files)) }}
                  >
                    <span className="plus">+</span>
                    <span><b>Drop PDFs here</b> or browse · <span className="muted">PDF, TXT, MD</span></span>
                    <input type="file" multiple accept=".pdf,.txt,.md" hidden
                      onChange={(e) => { if (e.target.files) addResult(api.upload(e.target.files)); e.target.value = '' }} />
                  </label>
                  <button className={`btn sm ghost ${pasteOpen ? 'active' : ''}`} onClick={() => setPasteOpen(!pasteOpen)}>Paste text</button>
                  <button className="btn sm ghost" onClick={() => addResult(api.loadSamples())}>Load {status?.samples_available ?? ''} samples</button>
                </div>
                {pasteOpen && (
                  <div className="paste">
                    <input placeholder="Project title" value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)} />
                    <textarea rows={3} placeholder="Abstract, project summary or pitch…" value={pasteText} onChange={(e) => setPasteText(e.target.value)} />
                    <div className="actions">
                      <button className="btn sm" disabled={!pasteText.trim()}
                        onClick={() => { addResult(api.paste(pasteTitle, pasteText)); setPasteText(''); setPasteTitle(''); setPasteOpen(false) }}>
                        Add text
                      </button>
                    </div>
                  </div>
                )}
                {notice && (
                  <div key={notice.key} className={`toast ${notice.errors.length && !notice.added ? 'bad' : ''}`} role="status">
                    <span className="toast-icon">{notice.errors.length && !notice.added ? '!' : '✓'}</span>
                    <div className="toast-msg">
                      {notice.added > 0 && <b>{notice.added} document{notice.added === 1 ? '' : 's'} added. </b>}
                      {notice.skipped > 0 && <span>{notice.skipped} already in the workspace. </span>}
                      {notice.added === 0 && notice.skipped === 0 && !notice.errors.length && <span>Nothing new to add.</span>}
                      {notice.errors.map((e) => <div key={e} className="err">{e}</div>)}
                    </div>
                    <button className="toast-x" onClick={() => setNotice(null)} aria-label="Dismiss">×</button>
                    <i className="toast-timer" />
                  </div>
                )}
              </div>

              {docs.length > 0 && (
                <div className="panel" style={{ marginTop: 16 }}>
                  <div className="toolbar">
                    <span />
                    {notExtracted.length > 0 && <a className="next-link" href="#profiles">Next: extract {notExtracted.length} in step 02 →</a>}
                  </div>
                  <table className="doclist">
                    <thead><tr><th>Project</th><th>Source</th><th className="num">Characters</th><th /></tr></thead>
                    <tbody>
                      {docs.map((d) => (
                        <tr key={d.id}>
                          <td className="title">
                            {displayTitle(d)}
                            {d.extraction && d.extraction.profile.title !== d.title && <div className="file">{d.title}</div>}
                          </td>
                          <td className="src">{d.source.startsWith('http') ? <a href={d.source} target="_blank">{d.source.replace(/^https?:\/\//, '')}</a> : d.source}</td>
                          <td className="num">{d.chars.toLocaleString()}{d.pages ? ` · ${d.pages}p` : ''}</td>
                          <td className="num"><button className="text-btn" disabled={!!busy[d.id]} onClick={async () => { await api.remove(d.id); refresh() }}>Remove</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ),
        })}

        {/* 02 EXTRACT ------------------------------------------------------ */}
        {Step({
          i: 1, heading: 'Structured, evidence-backed profiles.', src: 'LLM call 1 · prompts/extract.md · schemas.py',
          desc: 'Every field is either supported by a verbatim quote or marked as not stated. Each quote is then checked against the source text, so invented evidence is flagged in red.',
          children: docs.length === 0 ? <div className="locked">Add documents in step 01 first.</div> : (
            <div className="rows">
              <div className="toolbar">
                <Progress done={extracted.length} total={docs.length} running={extracting} verb="extracted" next={{ id: 'scores', label: 'Assess' }} />
                {notExtracted.length > 0 && (
                  <div className="run">
                    {!extracting && <span className="estimate" title="Estimated time and API cost before running">{estimate('extract', notExtracted)}</span>}
                    <button className="btn sm" disabled={extracting > 0} onClick={() => runAll('extract')}>
                      {extracting ? 'Extracting…' : `Extract ${notExtracted.length} document${notExtracted.length === 1 ? '' : 's'}`}
                    </button>
                  </div>
                )}
              </div>
              {notExtracted.map((d) => (
                <PendingRow key={d.id} title={displayTitle(d)} verb="Extract" running={busy[d.id] === 'extract'}
                  error={errors[d.id]?.step === 'extract' ? errors[d.id].msg : undefined}
                  disabled={!!busy[d.id]} onAction={() => runStep(d.id, 'extract')} />
              ))}
              {extracted.map((d) => <ProfileRow key={d.id} doc={d} busy={!!busy[d.id]} onRerun={() => runStep(d.id, 'extract', true)} />)}
            </div>
          ),
        })}

        {/* 03 ASSESS ------------------------------------------------------- */}
        {Step({
          i: 2, heading: 'Scored against a transparent rubric.', src: 'LLM call 2 · prompts/assess.md · config/rubric.yaml',
          desc: 'Each dimension gets 1 to 5 against written anchors, with a rationale and cited evidence. The overall figure is a weighted sum computed in code, never by the model.',
          children: extracted.length === 0 || !rubric ? <div className="locked">Extract at least one profile in step 02 first.</div> : (
            <div className="rows">
              <div className="toolbar">
                <Progress done={assessed.length} total={extracted.length} running={scoring} verb="scored" next={assessed.length > 1 ? { id: 'portfolio', label: 'Compare' } : undefined} />
                {notScored.length > 0 && (
                  <div className="run">
                    {!scoring && <span className="estimate" title="Estimated time and API cost before running">{estimate('assess', notScored)}</span>}
                    <button className="btn sm" disabled={scoring > 0} onClick={() => runAll('assess')}>
                      {scoring ? 'Scoring…' : `Score ${notScored.length} profile${notScored.length === 1 ? '' : 's'}`}
                    </button>
                  </div>
                )}
              </div>
              {(() => {
                const old = notScored.filter((d) => d.outdated_rubric)
                return old.length > 0 && (
                  <div className="rubric-note">
                    <b>Rubric updated to v{rubric.version}.</b> {old.length} project{old.length === 1 ? ' was' : 's were'} scored
                    with v{old[0].outdated_rubric}. Those scores are hidden so old and new results are never mixed; score again to
                    update the ranking, charts and reports. Extraction does not need to re-run.
                  </div>
                )
              })()}
              <RubricPanel rubric={rubric} />
              {notScored.map((d) => (
                <PendingRow key={d.id} title={displayTitle(d)} verb="Score" running={busy[d.id] === 'assess'}
                  error={errors[d.id]?.step === 'assess' ? errors[d.id].msg : undefined}
                  disabled={!!busy[d.id]} onAction={() => runStep(d.id, 'assess').then(() => api.compare().then(setCompare))} />
              ))}
              {assessed.map((d) => (
                <ScoreRow key={d.id} doc={d} dims={rubric.dimensions} busy={!!busy[d.id]}
                  onRerun={() => runStep(d.id, 'assess', true).then(() => api.compare().then(setCompare))} />
              ))}
            </div>
          ),
        })}

        {/* 04 COMPARE ------------------------------------------------------ */}
        {Step({
          i: 3, heading: 'The portfolio, side by side.', src: 'compare.py · pandas',
          desc: 'All scored projects in one pandas DataFrame, ranked by the weighted overall score. Changing a weight in the rubric re-ranks without a new API call.',
          children: compare && compare.rows.length > 1 && rubric
            ? <Portfolio data={compare} dims={rubric.dimensions} docs={docs} />
            : <div className="locked">Score at least two projects to compare them.</div>,
        })}

        {/* 05 REPORT ------------------------------------------------------- */}
        {Step({
          i: 4, heading: 'Take it with you.', src: 'report.py · Jinja2 · openpyxl',
          desc: 'A one-page profile per project for a funder, and the full portfolio as a spreadsheet for further analysis.',
          children: assessed.length === 0 ? <div className="locked">Nothing scored yet.</div> : (
            <div className="panel">
              <div className="toolbar">
                <span className="hint">Whole portfolio as a spreadsheet</span>
                <div className="run">
                  <a className="btn xs" href="/api/export/portfolio.xlsx">↓ Excel</a>
                  <a className="btn xs ghost" href="/api/export/portfolio.csv">↓ CSV</a>
                </div>
              </div>
              <div className="profiles-head">
                <span className="eyebrow">One-page project profiles</span>
                <span className="hint">Printable report per project: scores, reasoning, evidence, risks. Print to PDF from the browser.</span>
              </div>
              <ul className="profile-list">
                {[...assessed]
                  .sort((x, y) => (y.assessment!.overall - x.assessment!.overall))
                  .map((d) => {
                    const rank = compare?.rows.find((r) => r.doc_id === d.id)?.rank
                    return (
                      <li key={d.id}>
                        <a href={`/api/documents/${d.id}/report.html`} target="_blank">
                          <span className="rk">{rank ?? '–'}</span>
                          <span className="pl-title" title={displayTitle(d)}>{displayTitle(d)}</span>
                          <span className="pl-score">{d.assessment!.overall.toFixed(2)}</span>
                          <span className="pl-open">Open ↗</span>
                        </a>
                      </li>
                    )
                  })}
              </ul>
            </div>
          ),
        })}
      </main>

      <footer>
        <div className="wrap maint">
          <span className="eyebrow">Workspace</span>
          <button className="text-btn" disabled={!maint?.outdated_assessments || working > 0}
            title="Scores made with an older rubric version. They are already hidden; this deletes them."
            onClick={() => maintain('Outdated scores', `Delete ${maint?.outdated_assessments} score(s) made with an older rubric? They are already hidden from the results.`, api.clearOutdated, 'scores')}>
            Delete outdated scores ({maint?.outdated_assessments ?? 0})
          </button>
          <button className="text-btn" disabled={!maint?.cached_calls || working > 0}
            title="Saved model responses. Clearing means the next run calls Claude again and costs money."
            onClick={() => maintain('Model cache', `Clear ${maint?.cached_calls} saved model responses? Re-running a step afterwards calls Claude again and costs API credit. Existing results stay.`, api.clearCache, 'cached responses')}>
            Clear model cache ({maint?.cached_calls ?? 0})
          </button>
          <button className="text-btn danger" disabled={!maint?.documents || working > 0}
            onClick={() => maintain('Reset', `Delete all ${maint?.documents} documents and their profiles and scores? This cannot be undone. The model cache is kept, so re-adding the same documents is free.`, api.resetWorkspace, 'documents')}>
            Reset workspace
          </button>
          {maintMsg && <span className="maint-msg">{maintMsg}</span>}
        </div>
        <div className="wrap">
          <span>Independent interview prototype. Not an Else Thinking product.</span>
          <span>Scores are model-generated against an illustrative rubric and need human review.</span>
        </div>
      </footer>
    </>
  )
}
