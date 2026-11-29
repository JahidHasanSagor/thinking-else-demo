import { useCallback, useEffect, useState } from 'react'
import { api, pool } from './api'
import { Portfolio, ProfileRow, RubricPanel, ScoreRow } from './components'
import type { CompareData, DocSummary, Rubric, Status } from './types'

type Busy = Record<string, 'extract' | 'assess' | undefined>

const STEPS = [
  { id: 'documents', title: 'Ingest' },
  { id: 'profiles', title: 'Extract' },
  { id: 'scores', title: 'Assess' },
  { id: 'portfolio', title: 'Compare' },
  { id: 'export', title: 'Report' },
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

  const extracted = docs.filter((d) => d.extraction)
  const assessed = docs.filter((d) => d.assessment)
  const pendingExtract = docs.length - extracted.length
  const pendingScore = extracted.length - assessed.length
  const working = Object.values(busy).filter(Boolean).length
  const costOf = (d: DocSummary) => (d.extraction?.meta.cost_usd ?? 0) + (d.assessment?.meta.cost_usd ?? 0)
  const totalCost = docs.reduce((s, d) => s + costOf(d), 0)
  const stepDone = [docs.length > 0, extracted.length > 0, assessed.length > 0, assessed.length > 1, assessed.length > 0]
  const stepState = [
    docs.length ? `${docs.length} loaded` : 'not started',
    docs.length ? `${extracted.length} of ${docs.length} profiled` : 'waiting for documents',
    extracted.length ? `${assessed.length} of ${extracted.length} scored` : 'waiting for profiles',
    assessed.length > 1 ? `${assessed.length} ranked` : 'needs 2 scored projects',
    assessed.length ? `${assessed.length} reports ready` : 'nothing to export yet',
  ]
  const stepHead = (i: number, label: string) => (
    <div className="eyebrow-row">
      <span className="eyebrow">Step 0{i + 1} · {label}</span>
      <span className={`chip ${stepDone[i] ? 'done' : ''}`}>{stepState[i]}</span>
    </div>
  )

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
          <a href="#documents" className="wordmark">Else Thinking<small>Interview demo · Data &amp; AI trainee</small></a>
          <nav className="topnav">
            {STEPS.map((s, i) => (
              <a key={s.id} href={`#${s.id}`} className={stepDone[i] ? 'done' : ''}>{s.title}<span className="c">0{i + 1}</span></a>
            ))}
          </nav>
          <div className="conn">{conn}{status && <span className="spend"> · ${totalCost.toFixed(3)}{working > 0 && ` · ${working} running`}</span>}</div>
        </div>
      </div>

      <main className="wrap">
        {/* 01 INGEST -------------------------------------------------------- */}
        <section className="step" id="documents">
          <div className="sec-head">
            <div>{stepHead(0, 'Ingest')}<h2>Bring in the documents.</h2></div>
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
            <div>{stepHead(1, 'Extract')}<h2>Structured, evidence-backed profiles.</h2></div>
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
            <div>{stepHead(2, 'Assess')}<h2>Scored against a transparent rubric.</h2></div>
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
            <div>{stepHead(3, 'Compare')}<h2>The portfolio, side by side.</h2></div>
            <p className="desc">All scored projects in one pandas DataFrame, ranked by the weighted overall score. Changing a weight in the rubric re-ranks without a new API call.<span className="src">compare.py · pandas</span></p>
          </div>
          {compare && compare.rows.length > 1 && rubric
            ? <Portfolio data={compare} dims={rubric.dimensions} />
            : <div className="locked">Score at least two projects to compare them.</div>}
        </section>

        {/* 05 REPORT -------------------------------------------------------- */}
        <section className="step" id="export">
          <div className="sec-head">
            <div>{stepHead(4, 'Report')}<h2>Take it with you.</h2></div>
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
