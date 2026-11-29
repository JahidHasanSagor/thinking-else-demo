import { useCallback, useEffect, useState } from 'react'
import { api, pool } from './api'
import { Cell, Portfolio, ProfileRow, RubricPanel, ScoreRow } from './components'
import type { CompareData, DocSummary, Rubric, Status } from './types'

type Busy = Record<string, 'extract' | 'assess' | undefined>

const STEPS = [
  { id: 'documents', title: 'Ingest', text: 'Upload PDFs or paste abstracts, grant summaries and pitch text.' },
  { id: 'profiles', title: 'Extract', text: 'An LLM builds a structured profile. Every claim cites a verbatim quote.' },
  { id: 'scores', title: 'Assess', text: 'Six rubric dimensions scored 1 to 5 with rationale and evidence.' },
  { id: 'portfolio', title: 'Compare', text: 'Rank projects and map maturity against market potential.' },
  { id: 'export', title: 'Report', text: 'One-page profiles plus CSV and Excel for the whole portfolio.' },
]

export default function App() {
  const [status, setStatus] = useState<Status | null>(null)
  const [rubric, setRubric] = useState<Rubric | null>(null)
  const [docs, setDocs] = useState<DocSummary[]>([])
  const [compare, setCompare] = useState<CompareData | null>(null)
  const [busy, setBusy] = useState<Busy>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<{ added: number; errors: string[] } | null>(null)
  const [pasteTitle, setPasteTitle] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [backendDown, setBackendDown] = useState(false)
  const [scrolled, setScrolled] = useState(false)

  const refresh = useCallback(async () => {
    setDocs(await api.documents())
    setCompare(await api.compare())
  }, [])

  useEffect(() => {
    Promise.all([api.status(), api.rubric()])
      .then(([s, r]) => { setStatus(s); setRubric(r); return refresh() })
      .catch(() => setBackendDown(true))
    const onScroll = () => setScrolled(window.scrollY > 8)
    window.addEventListener('scroll', onScroll)
    return () => window.removeEventListener('scroll', onScroll)
  }, [refresh])

  const updateDoc = (d: DocSummary) => setDocs((prev) => prev.map((x) => (x.id === d.id ? d : x)))

  const addResult = async (p: Promise<{ added: string[]; errors: string[] }>) => {
    try {
      const r = await p
      setNotice({ added: r.added.length, errors: r.errors })
    } catch (e) {
      setNotice({ added: 0, errors: [(e as Error).message] })
    }
    await refresh()
  }

  // One step for one document; errors stay per document so one failure doesn't block the rest.
  const runStep = async (d: DocSummary, step: 'extract' | 'assess', bypassCache = false) => {
    setBusy((b) => ({ ...b, [d.id]: step }))
    setErrors((e) => ({ ...e, [d.id]: '' }))
    try {
      updateDoc(await (step === 'extract' ? api.extract(d.id, bypassCache) : api.assess(d.id, bypassCache)))
    } catch (e) {
      setErrors((x) => ({ ...x, [d.id]: `${step === 'extract' ? 'Extraction' : 'Scoring'} failed: ${(e as Error).message}` }))
    } finally {
      setBusy((b) => ({ ...b, [d.id]: undefined }))
    }
  }

  const runAll = async (step: 'extract' | 'assess') => {
    const todo = docs.filter((d) => (step === 'extract' ? !d.extraction : d.extraction && !d.assessment))
    await pool(todo, 4, (d) => runStep(d, step))
    setCompare(await api.compare())
  }

  const loadSamplesAndGo = async () => {
    await addResult(api.loadSamples())
    document.getElementById('profiles')?.scrollIntoView()
  }

  // ---- derived numbers for the overview -----------------------------------
  const extracted = docs.filter((d) => d.extraction)
  const assessed = docs.filter((d) => d.assessment)
  const pendingExtract = docs.length - extracted.length
  const pendingScore = extracted.length - assessed.length
  const working = Object.values(busy).filter(Boolean).length
  const costOf = (d: DocSummary) => (d.extraction?.meta.cost_usd ?? 0) + (d.assessment?.meta.cost_usd ?? 0)
  const timeOf = (d: DocSummary) => (d.extraction?.meta.latency_s ?? 0) + (d.assessment?.meta.latency_s ?? 0)
  const totalCost = docs.reduce((s, d) => s + costOf(d), 0)
  const groundings = docs.flatMap((d) => [d.extraction?.grounding, d.assessment?.grounding]).filter((g) => g != null)
  const qTotal = groundings.reduce((s, g) => s + g.total, 0)
  const qFound = groundings.reduce((s, g) => s + g.found, 0)
  const avgCost = assessed.length ? assessed.reduce((s, d) => s + costOf(d), 0) / assessed.length : null
  const avgTime = assessed.length ? assessed.reduce((s, d) => s + timeOf(d), 0) / assessed.length : null
  const stepState = [
    docs.length ? `${docs.length} loaded` : 'waiting',
    extracted.length ? `${extracted.length} of ${docs.length} profiled` : 'waiting',
    assessed.length ? `${assessed.length} scored` : 'waiting',
    assessed.length > 1 ? `${assessed.length} ranked` : 'needs 2 scored',
    assessed.length ? 'ready' : 'waiting',
  ]
  const stepDone = [docs.length > 0, extracted.length > 0, assessed.length > 0, assessed.length > 1, assessed.length > 0]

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

  return (
    <>
      {/* ---- top bar -------------------------------------------------------- */}
      <div className={`topbar ${scrolled ? 'scrolled' : ''}`}>
        <div className="wrap">
          <a href="#top" className="wordmark">Innovation Potential Assessor<small>prepared for Else Thinking</small></a>
          <nav className="topnav">
            {STEPS.map((s, i) => (
              <a key={s.id} href={`#${s.id}`} className={stepDone[i] ? 'done' : ''}>{s.title}<span className="c">0{i + 1}</span></a>
            ))}
          </nav>
          <div className="conn">{conn}</div>
        </div>
      </div>

      {/* ---- hero ----------------------------------------------------------- */}
      <header className="hero" id="top">
        <div className="wrap">
          <div className="eyebrow">Interview demo · Data &amp; AI trainee · Else Thinking</div>
          <h1>From research document to comparable innovation potential.</h1>
          <p className="lede">
            A working prototype of an LLM workflow that reads project documents, extracts an evidence-backed profile,
            scores it against a transparent rubric and ranks a portfolio side by side, with cost, latency and
            hallucination checks visible at every step.
          </p>
          <div className="actions">
            <button className="btn" onClick={loadSamplesAndGo}>Load sample projects →</button>
            <a className="btn ghost" href="#how">How it works</a>
          </div>
          <p className="hero-note">
            Independent prototype built by a candidate. Not affiliated with or endorsed by Else Thinking; the rubric is my own
            illustrative assumption and is configured in a single YAML file.
          </p>
        </div>
      </header>

      {/* ---- how it works --------------------------------------------------- */}
      <section className="how" id="how">
        <div className="wrap">
          <div className="eyebrow">How it works</div>
          <h2>Five steps, two LLM calls, every number traceable to a quote.</h2>
          <div className="steps">
            {STEPS.map((s, i) => (
              <a key={s.id} href={`#${s.id}`} className={stepDone[i] ? 'done' : ''}>
                <div className="num">0{i + 1}</div>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
                <div className="state">{stepDone[i] ? '● ' : '○ '}{stepState[i]}</div>
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* ---- at a glance ---------------------------------------------------- */}
      <section className="glance">
        <div className="wrap">
          <div className="eyebrow">At a glance</div>
          <h2>{assessed.length ? 'Where the portfolio stands right now.' : 'Live numbers appear here as you run the pipeline.'}</h2>
          <div className="kpis">
            <div className="kpi"><div className="v">{docs.length}</div><div className="l">Documents</div></div>
            <div className="kpi"><div className="v">{extracted.length}</div><div className="l">Profiles extracted</div></div>
            <div className="kpi"><div className="v">{assessed.length}</div><div className="l">Projects scored</div></div>
            <div className="kpi"><div className="v">{qTotal ? Math.round((qFound / qTotal) * 100) : '–'}<small>{qTotal ? '%' : ''}</small></div><div className="l">Quotes found in source</div></div>
            <div className="kpi"><div className="v">{avgCost == null ? '–' : `$${avgCost.toFixed(3)}`}</div><div className="l">Cost per project</div></div>
            <div className="kpi"><div className="v">{avgTime == null ? '–' : avgTime.toFixed(1)}<small>{avgTime == null ? '' : 's'}</small></div><div className="l">Model time per project</div></div>
          </div>

          {compare && compare.rows.length > 0 && rubric ? (
            <div className="podium">
              {compare.rows.slice(0, 3).map((r) => (
                <a key={String(r.doc_id)} className="pod" href="#portfolio">
                  <div className="top"><span className="rank">Rank {String(r.rank).padStart(2, '0')}</span><span className="rank">TRL {r.trl ?? '–'}</span></div>
                  <div className="ov">{Number(r.overall).toFixed(2)}<small> / 5</small></div>
                  <div className="t">{r.title}</div>
                  <div className="chips">{rubric.dimensions.map((d) => <span key={d.id} title={d.name}><Cell v={r[d.id]} /></span>)}</div>
                </a>
              ))}
            </div>
          ) : (
            <div className="empty-glance">
              Start with <b>Load sample projects</b> above: 8 real arXiv abstracts chosen to spread out (applied engineering,
              pure theory, and a few ambiguous cases). Then extract and score them below.
            </div>
          )}
          {status && <p className="muted" style={{ marginTop: 28, fontSize: 13 }}>Session spend ${totalCost.toFixed(3)} · {conn} · effort {status.effort}{working > 0 && ` · working on ${working}`}</p>}
        </div>
      </section>

      <main className="wrap">
        {/* 01 INGEST -------------------------------------------------------- */}
        <section className="step" id="documents">
          <div className="sec-head">
            <div><div className="eyebrow">Step 01 · Ingest</div><h2>Bring in the documents.</h2></div>
            <p className="desc">Abstracts, grant summaries or pitch text. PDFs are converted to text, and each document is identified by a hash of its content so it is never stored twice.<span className="src">ingest.py · pdfplumber</span></p>
          </div>

          <div className="panel">
            <div className="ingest">
              <label
                className={`drop ${dragOver ? 'over' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) addResult(api.upload(e.dataTransfer.files)) }}
              >
                <span className="plus">+</span>
                <strong>Drop files or browse</strong>
                <span>PDF, TXT or Markdown, up to 60,000 characters each.</span>
                <input type="file" multiple accept=".pdf,.txt,.md" hidden
                  onChange={(e) => { if (e.target.files) addResult(api.upload(e.target.files)); e.target.value = '' }} />
              </label>
              <div className="paste">
                <div className="eyebrow" style={{ marginBottom: 8 }}>Or paste text</div>
                <input placeholder="Project title" value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)} />
                <textarea rows={3} placeholder="Abstract, project summary or pitch…" value={pasteText} onChange={(e) => setPasteText(e.target.value)} />
                <div className="actions">
                  <button className="btn sm" disabled={!pasteText.trim()}
                    onClick={() => { addResult(api.paste(pasteTitle, pasteText)); setPasteText(''); setPasteTitle('') }}>
                    Add text
                  </button>
                  <button className="btn sm ghost" onClick={() => addResult(api.loadSamples())}>Load {status?.samples_available ?? ''} samples</button>
                </div>
              </div>
            </div>
            {notice && (
              <div className="notice">
                {notice.added} document{notice.added === 1 ? '' : 's'} added.
                {notice.errors.map((e) => <div key={e} className="err">{e}</div>)}
              </div>
            )}
          </div>

          {docs.length > 0 && (
            <div className="panel" style={{ marginTop: 20 }}>
              <table className="doclist">
                <thead><tr><th>Title</th><th>Source</th><th className="num">Characters</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td className="title">{d.title}</td>
                      <td className="src">{d.source.startsWith('http') ? <a href={d.source} target="_blank">{d.source.replace(/^https?:\/\//, '')}</a> : d.source}</td>
                      <td className="num">{d.chars.toLocaleString()}{d.pages ? ` · ${d.pages}p` : ''}</td>
                      <td className="state-cell">
                        {busy[d.id] ? <><span className="dot warn" />{busy[d.id] === 'extract' ? 'extracting' : 'scoring'}…</>
                          : d.assessment ? <><span className="dot ok" />scored</>
                          : d.extraction ? <><span className="dot" />extracted</>
                          : <span className="muted">waiting</span>}
                        {errors[d.id] && <div className="err-line">{errors[d.id]}</div>}
                      </td>
                      <td className="num"><button className="text-btn" onClick={async () => { await api.remove(d.id); refresh() }}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 02 EXTRACT ------------------------------------------------------- */}
        <section className="step" id="profiles">
          <div className="sec-head">
            <div><div className="eyebrow">Step 02 · Extract</div><h2>Structured, evidence-backed profiles.</h2></div>
            <p className="desc">Every field is either supported by a verbatim quote or marked as not stated. Each quote is then checked against the source text, so invented evidence is flagged in red.<span className="src">LLM call 1 · prompts/extract.md · schemas.py</span></p>
          </div>
          {docs.length === 0 ? <div className="locked">Add documents in step 01 first.</div> : (
            <div className="rows">
              <div className="toolbar">
                <span className="hint">{extracted.length} of {docs.length} extracted. Click a row to open the profile.</span>
                <button className="btn sm" disabled={working > 0 || pendingExtract === 0} onClick={() => runAll('extract')}>
                  {pendingExtract ? `Extract ${pendingExtract} document${pendingExtract === 1 ? '' : 's'}` : 'All extracted'}
                </button>
              </div>
              {extracted.map((d) => <ProfileRow key={d.id} doc={d} busy={!!busy[d.id]} onRerun={() => runStep(d, 'extract', true)} />)}
            </div>
          )}
        </section>

        {/* 03 ASSESS -------------------------------------------------------- */}
        <section className="step" id="scores">
          <div className="sec-head">
            <div><div className="eyebrow">Step 03 · Assess</div><h2>Scored against a transparent rubric.</h2></div>
            <p className="desc">Each dimension gets 1 to 5 against written anchors, with a rationale and cited evidence. The overall figure is a weighted sum computed in code, never by the model.<span className="src">LLM call 2 · prompts/assess.md · config/rubric.yaml</span></p>
          </div>
          {extracted.length === 0 || !rubric ? <div className="locked">Extract at least one profile in step 02 first.</div> : (
            <div className="rows">
              <div className="toolbar">
                <span className="hint">{assessed.length} of {extracted.length} scored. Click a row for the radar and evidence.</span>
                <button className="btn sm" disabled={working > 0 || pendingScore === 0} onClick={() => runAll('assess')}>
                  {pendingScore ? `Score ${pendingScore} project${pendingScore === 1 ? '' : 's'}` : 'All scored'}
                </button>
              </div>
              <RubricPanel rubric={rubric} />
              {assessed.map((d) => (
                <ScoreRow key={d.id} doc={d} dims={rubric.dimensions} busy={!!busy[d.id]}
                  onRerun={() => runStep(d, 'assess', true).then(() => api.compare().then(setCompare))} />
              ))}
            </div>
          )}
        </section>

        {/* 04 COMPARE ------------------------------------------------------- */}
        <section className="step" id="portfolio">
          <div className="sec-head">
            <div><div className="eyebrow">Step 04 · Compare</div><h2>The portfolio, side by side.</h2></div>
            <p className="desc">All scored projects in one pandas DataFrame, ranked by the weighted overall score. Changing a weight in the rubric re-ranks without a new API call.<span className="src">compare.py · pandas</span></p>
          </div>
          {compare && compare.rows.length > 1 && rubric
            ? <Portfolio data={compare} dims={rubric.dimensions} />
            : <div className="locked">Score at least two projects to compare them.</div>}
        </section>

        {/* 05 REPORT -------------------------------------------------------- */}
        <section className="step" id="export">
          <div className="sec-head">
            <div><div className="eyebrow">Step 05 · Report</div><h2>Take it with you.</h2></div>
            <p className="desc">A one-page profile per project for a funder, and the full portfolio as a spreadsheet for further analysis.<span className="src">report.py · Jinja2 · openpyxl</span></p>
          </div>
          {assessed.length === 0 ? <div className="locked">Nothing scored yet.</div> : (
            <div className="panel exports">
              <div className="left">
                <a className="btn" href="/api/export/portfolio.xlsx">Portfolio as Excel</a>
                <a className="btn ghost" href="/api/export/portfolio.csv">Portfolio as CSV</a>
              </div>
              <div className="right">
                <div className="eyebrow">One-page project profiles</div>
                <ul>
                  {assessed.map((d) => (
                    <li key={d.id}><span className="arrow">↗</span><a href={`/api/documents/${d.id}/report.html`} target="_blank">{d.extraction?.profile.title ?? d.title}</a></li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>
      </main>

      <footer>
        <div className="wrap">
          <span>Independent interview prototype prepared for Else Thinking. Not an Else Thinking product.</span>
          <span>Scores are model-generated against an illustrative rubric and need human review.</span>
        </div>
      </footer>
    </>
  )
}
