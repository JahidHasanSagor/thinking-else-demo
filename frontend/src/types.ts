// Mirrors backend/core/schemas.py. Kept by hand: small enough that codegen isn't worth it.

export interface Claim { value: string | null; evidence: string[] }
export interface TRL { level: number | null; justification: string; evidence: string[] }
export interface SDGLink { sdg: number; name: string; evidence: string[] }

export interface ProjectProfile {
  title: string
  research_field: string
  problem: Claim
  solution: Claim
  trl: TRL
  target_markets: Claim
  potential_customers: Claim
  team_signals: Claim
  ip_signals: Claim
  funding_signals: Claim
  societal_impact: Claim
  sdgs: SDGLink[]
  key_risks: string[]
  open_questions: string[]
}

export interface RunMeta {
  model: string
  input_tokens: number
  output_tokens: number
  cost_usd: number
  latency_s: number
  cached: boolean
  attempts: number
}

export interface QuoteCheck { field: string; quote: string; status: 'exact' | 'fuzzy' | 'not_found'; similarity: number }
export interface Grounding { total: number; found: number; checks: QuoteCheck[] }

export interface ExtractionResult { profile: ProjectProfile; meta: RunMeta; grounding: Grounding }

export interface DimensionScore {
  dimension_id: string
  score: number
  rationale: string
  evidence: string[]
  insufficient_evidence: boolean
}

export interface AssessmentResult {
  rubric_version: string
  scores: DimensionScore[]
  summary: string
  overall: number
  meta: RunMeta
  grounding: Grounding
}

export interface DocSummary {
  id: string
  title: string
  source: string
  chars: number
  pages: number | null
  extraction: ExtractionResult | null
  assessment: AssessmentResult | null
  outdated_rubric: string | null
}

export interface Dimension {
  id: string
  name: string
  weight: number
  question: string
  anchors: Record<string, string>
}

export interface Rubric {
  version: string
  missing_evidence_rule: string
  dimensions: Dimension[]
}

export interface Status {
  provider: string
  model: string
  effort: string
  has_key: boolean
  rubric_version: string
  samples_available: number
  pricing: { input: number; output: number }
}

export type CompareRow = Record<string, string | number | null>
export interface DimStat { id: string; name: string; mean: number; min: number; max: number }
export interface CompareData { rows: CompareRow[]; stats: DimStat[] }
