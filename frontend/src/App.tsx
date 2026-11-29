import { useCallback, useEffect, useState } from 'react'
import { api, pool } from './api'
import { Portfolio, ProfileRow, RubricPanel, ScoreRow } from './components'
import type { CompareData, DocSummary, Rubric, Status } from './types'

type Busy = Record<string, 'extract' | 'assess' | undefined>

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

  const refresh = useCallback(async () => {
    setDocs(await api.documents())
    setCompare(await api.compare())
  }, [])

  useEffect(() => {
    Promise.all([api.status(), api.rubric()])
      .then(([s, r]) => { setStatus(s); setRubric(r); return refresh() })
      .catch(() => setBackendDown(true))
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
  const totalCost = docs.reduce((s, d) => s + (d.extraction?.meta.cost_usd ?? 0) + (d.assessment?.meta.cost_usd ?? 0), 0)
  const working = Object.values(busy).filter(Boolean).length

  if (backendDown) {
    return (
      <div className="page">
        <div className="backend-down">
          <h2>Backend not reachable</h2>
          <p>The API on port 8000 did not answer. Start everything with <code>./dev.sh</code> from the project folder.</p>
        </div>
      </div>
    )
  }

  const keyState = !status ? null : status.provider === 'fake'
    ? <><span className="dot warn" />Offline mode, heuristic output</>
    : status.has_key ? <><span className="dot ok" />Connected to Anthropic</> : <><span className="dot bad" />No API key in .env</>

  const steps = [
    { id: 'documents', label: 'Documents', count: docs.length, done: docs.length > 0 },
    { id: 'profiles', label: 'Profiles', count: extracted.length, done: extracted.length > 0 },
    { id: 'scores', label: 'Scores', count: assessed.length, done: assessed.length > 0 },
    { id: 'portfolio', label: 'Portfolio', count: null, done: assessed.length > 1 },
    { id: 'export', label: 'Export', count: null, done: assessed.length > 0 },
  ]

  return (
    <div className="page">
      <header className="masthead">
        <div>
          <h1>Innovation Potential Assessor</h1>
          <p className="dek">
            Reads research project documents, extracts an evidence-backed profile, scores it against a transparent rubric and
            compares projects side by side. A working prototype; the rubric is an illustrative assumption.
          </p>
        </div>
        {status && (
          <div className="runinfo">
            <div>{keyState}</div>
            <div>Model <b>{status.model}</b> · effort {status.effort}</div>
            <div>Spend this session <b>${totalCost.toFixed(3)}</b>{working > 0 && <> · working on {working}</>}</div>
          </div>
        )}
      </header>

      <nav className="pipeline">
        {steps.map((s, i) => (
          <a key={s.id} href={`#${s.id}`} className={s.done ? 'done' : ''}>
            <span className="n">0{i + 1}</span>{s.label}{s.count !== null && <span className="count">{s.count}</span>}
          </a>
        ))}
      </nav>

      {/* 01 DOCUMENTS ------------------------------------------------------ */}
      <section id="documents">
        <div className="sec-head">
          <span className="n">01</span><h2>Documents</h2><span className="src">ingest.py · pdfplumber</span>
          <p>Abstracts, grant summaries or pitch text. PDFs are converted to text; each document is identified by a hash of its content.</p>
        </div>

        <div className="ingest">
          <label
            className={`drop ${dragOver ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) addResult(api.upload(e.dataTransfer.files)) }}
          >
            <strong>Drop files here or choose from disk</strong>
            <span>PDF, TXT or Markdown. Up to 60,000 characters each.</span>
            <input type="file" multiple accept=".pdf,.txt,.md" hidden
              onChange={(e) => { if (e.target.files) addResult(api.upload(e.target.files)); e.target.value = '' }} />
          </label>
          <div className="paste">
            <div className="or">Or paste text</div>
            <input placeholder="Project title" value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)} />
            <textarea rows={3} placeholder="Abstract, project summary or pitch…" value={pasteText} onChange={(e) => setPasteText(e.target.value)} />
            <div className="actions">
              <button className="btn ghost" disabled={!pasteText.trim()}
                onClick={() => { addResult(api.paste(pasteTitle, pasteText)); setPasteText(''); setPasteTitle('') }}>
                Add text
              </button>
              <button className="btn ghost" onClick={() => addResult(api.loadSamples())}>
                Load {status?.samples_available ?? ''} sample projects
              </button>
            </div>
          </div>
        </div>

        {notice && (
          <div className="notice">
            {notice.added} document{notice.added === 1 ? '' : 's'} added.
            {notice.errors.map((e) => <div key={e} className="err">{e}</div>)}
          </div>
        )}

        {docs.length > 0 && (
          <table className="doclist">
            <thead><tr><th>Title</th><th>Source</th><th className="num">Length</th><th>Status</th><th /></tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td className="title">{d.title}</td>
                  <td className="src">{d.source.startsWith('http') ? <a href={d.source} target="_blank">{d.source.replace(/^https?:\/\//, '')}</a> : d.source}</td>
                  <td className="num">{d.chars.toLocaleString()}{d.pages ? ` · ${d.pages}p` : ''}</td>
                  <td className="state">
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
        )}
      </section>

      {/* 02 PROFILES ------------------------------------------------------- */}
      <section id="profiles">
        <div className="sec-head">
          <span className="n">02</span><h2>Profiles</h2><span className="src">LLM call 1 · prompts/extract.md</span>
          <p>Every field is either backed by a verbatim quote from the document or marked as not stated. Quotes are then checked against the source text.</p>
        </div>
        {docs.length === 0 ? <div className="locked">Add documents first.</div> : (
          <>
            <div className="actions">
              <button className="btn" disabled={working > 0 || pendingExtract === 0} onClick={() => runAll('extract')}>
                {pendingExtract ? `Extract ${pendingExtract} document${pendingExtract === 1 ? '' : 's'}` : 'All documents extracted'}
              </button>
            </div>
            {extracted.map((d) => <ProfileRow key={d.id} doc={d} busy={!!busy[d.id]} onRerun={() => runStep(d, 'extract', true)} />)}
          </>
        )}
      </section>

      {/* 03 SCORES --------------------------------------------------------- */}
      <section id="scores">
        <div className="sec-head">
          <span className="n">03</span><h2>Scores</h2><span className="src">LLM call 2 · prompts/assess.md</span>
          <p>Each dimension is scored 1 to 5 against written anchors, with a rationale and cited evidence. The overall figure is a weighted sum computed in code, not by the model.</p>
        </div>
        {extracted.length === 0 || !rubric ? <div className="locked">Extract at least one profile first.</div> : (
          <>
            <RubricPanel rubric={rubric} />
            <div className="actions">
              <button className="btn" disabled={working > 0 || pendingScore === 0} onClick={() => runAll('assess')}>
                {pendingScore ? `Score ${pendingScore} project${pendingScore === 1 ? '' : 's'}` : 'All profiles scored'}
              </button>
            </div>
            {assessed.map((d) => (
              <ScoreRow key={d.id} doc={d} dims={rubric.dimensions} busy={!!busy[d.id]}
                onRerun={() => runStep(d, 'assess', true).then(() => api.compare().then(setCompare))} />
            ))}
          </>
        )}
      </section>

      {/* 04 PORTFOLIO ------------------------------------------------------ */}
      <section id="portfolio">
        <div className="sec-head">
          <span className="n">04</span><h2>Portfolio</h2><span className="src">compare.py · pandas</span>
          <p>All scored projects in one table, ranked by the weighted overall score.</p>
        </div>
        {compare && compare.rows.length > 1 && rubric
          ? <Portfolio data={compare} dims={rubric.dimensions} />
          : <div className="locked">Score at least two projects to compare them.</div>}
      </section>

      {/* 05 EXPORT --------------------------------------------------------- */}
      <section id="export">
        <div className="sec-head">
          <span className="n">05</span><h2>Export</h2><span className="src">report.py</span>
        </div>
        {assessed.length === 0 ? <div className="locked">Nothing scored yet.</div> : (
          <div className="exports">
            <div className="actions" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <a className="btn" href="/api/export/portfolio.xlsx">Portfolio as Excel</a>
              <a className="btn ghost" href="/api/export/portfolio.csv">Portfolio as CSV</a>
            </div>
            <div>
              <div className="or">One-page project profiles</div>
              <ul>
                {assessed.map((d) => (
                  <li key={d.id}><span className="arrow">↗</span><a href={`/api/documents/${d.id}/report.html`} target="_blank">{d.extraction?.profile.title ?? d.title}</a></li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>

      <footer>
        <span>Independent prototype. Not affiliated with any company.</span>
        <span>Scores are model-generated against an illustrative rubric and need human review.</span>
      </footer>
    </div>
  )
}
