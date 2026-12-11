import { OFFERS } from '@/lib/offers'
import type { OfferType } from '@/types'

const STYLES: Record<OfferType, string> = {
  lead_capture: 'bg-[#AABFFF]/15 text-[#2E3A59] border-[#AABFFF]/50',
  business_analytics: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  sales_coaching: 'bg-amber-50 text-amber-700 border-amber-200',
}

interface Props {
  offerType: OfferType | null | undefined
  size?: 'sm' | 'md'
}

export default function OfferBadge({ offerType, size = 'md' }: Props) {
  const type: OfferType = offerType && offerType in OFFERS ? offerType : 'lead_capture'
  const offer = OFFERS[type]
  return (
    <span
      title={offer.description}
      className={`inline-flex items-center rounded-full border font-medium whitespace-nowrap ${STYLES[type]} ${
        size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
    >
      {offer.label}
    </span>
  )
}
