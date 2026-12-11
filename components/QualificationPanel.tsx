import type { Qualification } from '@/types'

const PRICE_LABELS: Record<Qualification['price_band'], string> = {
  under_3k: 'Under $3K',
  '3k_25k': '$3K–$25K',
  over_25k: 'Over $25K',
  unknown: 'Price not published',
}

function Fact({ label, value, evidence }: { label: string; value: string; evidence?: string | null }) {
  return (
    <div>
      <p className="font-medium text-brand mb-0.5">{label}</p>
      <p className="text-gray-600">{value}</p>
      {evidence && <p className="text-gray-400 mt-0.5 italic leading-relaxed">{evidence}</p>}
    </div>
  )
}

function yesNo(value: boolean | null): string {
  if (value === true) return 'Yes'
  if (value === false) return 'No'
  return 'Unclear'
}

export default function QualificationPanel({ qualification: q }: { qualification: Qualification }) {
  return (
    <div className="col-span-2 rounded-lg border border-[#AABFFF]/40 bg-white px-4 py-3 mb-1">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-[#2E3A59]">
          Qualification — read from their site
        </p>
        <span className="text-[10px] text-gray-400">{q.confidence} confidence</span>
      </div>

      {q.what_they_sell && <p className="text-xs text-gray-700 mb-3 leading-relaxed">{q.what_they_sell}</p>}

      <div className="grid grid-cols-2 gap-3 text-xs">
        <Fact label="Offer model" value={q.offer_model.replace(/_/g, ' ')} />
        <Fact label="Price band" value={PRICE_LABELS[q.price_band]} evidence={q.price_evidence} />
        <Fact label="Sells on calls" value={yesNo(q.sells_on_calls)} evidence={q.call_evidence} />
        <Fact
          label="Has a sales team"
          value={yesNo(q.has_sales_team)}
          evidence={q.sales_team_evidence ?? q.team_size_estimate}
        />
      </div>

      {q.pain_signals.length > 0 && (
        <div className="mt-3 pt-3 border-t border-gray-100">
          <p className="text-xs font-medium text-brand mb-1">Pain signals</p>
          <ul className="list-disc pl-4 text-xs text-gray-600 space-y-0.5">
            {q.pain_signals.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {q.material_to_upload.map((m) => (
          <span
            key={m}
            className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] text-emerald-700"
          >
            {m}
          </span>
        ))}
        {q.disqualifiers.map((d) => (
          <span
            key={d}
            className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] text-red-700"
          >
            disqualifier: {d.replace(/_/g, ' ')}
          </span>
        ))}
      </div>
    </div>
  )
}
