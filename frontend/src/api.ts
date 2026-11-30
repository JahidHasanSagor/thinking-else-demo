import type { CompareData, DocSummary, Rubric, Status } from './types'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api${path}`, init)
  if (!r.ok) {
    let detail = `${r.status} ${r.statusText}`
    try {
      const body = await r.json()
      if (body.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch { /* non-JSON error body */ }
    throw new Error(detail)
  }
  return r.json()
}

const post = <T>(path: string, body?: unknown) =>
  req<T>(path, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })

export interface AddResult { added: string[]; errors: string[] }

export const api = {
  status: () => req<Status>('/status'),
  rubric: () => req<Rubric>('/rubric'),
  documents: () => req<DocSummary[]>('/documents'),
  text: (id: string) => req<{ text: string }>(`/documents/${id}/text`),
  loadSamples: () => post<AddResult>('/documents/samples'),
  paste: (title: string, text: string) => post<AddResult>('/documents/text', { title, text }),
  upload: (files: FileList) => {
    const fd = new FormData()
    Array.from(files).forEach((f) => fd.append('files', f))
    return req<AddResult>('/documents/upload', { method: 'POST', body: fd })
  },
  remove: (id: string) => req<{ ok: boolean }>(`/documents/${id}`, { method: 'DELETE' }),
  extract: (id: string, refresh = false) => post<DocSummary>(`/documents/${id}/extract?refresh=${refresh}`),
  assess: (id: string, refresh = false) => post<DocSummary>(`/documents/${id}/assess?refresh=${refresh}`),
  compare: () => req<CompareData>('/compare'),
  usage: () => req<{ calls: number; cost_usd: number; input_tokens: number; output_tokens: number; since: string | null }>('/usage'),
  maintenance: () => req<{ documents: number; outdated_assessments: number; cached_calls: number }>('/maintenance'),
  clearOutdated: () => post<{ deleted: number }>('/maintenance/outdated'),
  clearCache: () => post<{ deleted: number }>('/maintenance/cache'),
  resetWorkspace: () => post<{ deleted: number }>('/maintenance/reset'),
}

/** Run async tasks with a concurrency limit (the backend handles them in parallel threads). */
export async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  const queue = [...items]
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift() as T)
  })
  await Promise.all(workers)
}
