import type { OfferType } from '@/types'

export interface OfferConfig {
  id: OfferType
  label: string
  description: string
  defaultCriteria: string[]
  intelSystemPrompt: string
  sequenceSystemPrompt: string
  sequenceAgencyDescription: string
}

export const OFFERS: Record<OfferType, OfferConfig> = {
  lead_capture: {
    id: 'lead_capture',
    label: 'Lead Capture',
    description:
      'Pitch chatbots, AI voice agents, and lead automation to businesses missing lead capture coverage.',
    defaultCriteria: ['chatbot', 'contact_form', 'services', 'online_booking', 'crm_emr'],
    intelSystemPrompt:
      'You are a sales intelligence analyst specializing in AI automation and lead capture for service businesses. Based on the business data provided, generate a concise prospect intelligence briefing for a sales rep who is about to make first contact. Focus on lead capture gaps — missing chatbot, poor contact form coverage, no booking integration, high-ticket services that justify automation. The outreach hook must be specific to this exact prospect — never generic. Be actionable and grounded only in what the data shows. Return only valid JSON, no preamble, no markdown.',
    sequenceSystemPrompt:
      'You are an expert cold email copywriter specializing in outbound sales for AI automation and chatbot services sold to small and mid-sized service businesses. Write personalized, conversational cold emails that do not sound like templates. Each email must reference specific details about this exact business. Never use generic phrases like "I came across your website" or "I hope this finds you well." Return only valid JSON — no preamble, no markdown.',
    sequenceAgencyDescription:
      'The sender is Valeriya Paine from Kalibri Studios — an AI automation agency that builds chatbots, AI voice agents, and agentic workflows for service businesses. Kalibri helps businesses capture and convert more leads automatically — after hours, on weekends, and during busy periods when staff can\'t respond.',
  },

  business_analytics: {
    id: 'business_analytics',
    label: 'Business Analytics',
    description:
      'Pitch BI dashboards and data analytics to multi-location or high-revenue businesses flying blind on their numbers.',
    defaultCriteria: ['analytics', 'locations', 'employee_count', 'revenue_range', 'crm_emr'],
    intelSystemPrompt:
      'You are a business intelligence consultant. Based on the business data provided, generate a concise prospect intelligence briefing for a data analytics consultant who is about to make first contact. Focus on operational complexity and data visibility gaps — multiple locations with no unified reporting, high revenue with only basic analytics, practice management software trapping data the owner can\'t query, fast growth with no dashboard to track it. The outreach hook must be specific to this exact prospect\'s data situation — never generic. Be actionable and grounded only in what the data shows. Return only valid JSON, no preamble, no markdown.',
    sequenceSystemPrompt:
      'You are an expert cold email copywriter specializing in outbound sales for business intelligence and data analytics services sold to small and mid-sized service businesses. Write personalized, conversational cold emails that do not sound like templates. Each email must reference specific details about this exact business\'s operational complexity and data situation. Never use generic phrases. Return only valid JSON — no preamble, no markdown.',
    sequenceAgencyDescription:
      'The sender is Valeriya Paine from Kalibri Studios — a data analytics and business intelligence agency that helps service businesses understand their numbers, build custom dashboards, and make better decisions from the data they already have. Kalibri connects to existing practice management software, booking systems, and POS data to surface revenue by service, patient retention, location performance, and operator productivity.',
  },

  sales_coaching: {
    id: 'sales_coaching',
    label: 'Sales Coaching (Kalibri AI)',
    description:
      'Pitch Kalibri AI — live in-call coaching and AI role play — to agencies, consultants, and IT/AI firms closing $3K–$25K engagements on booked calls.',
    defaultCriteria: ['services', 'online_booking', 'crm', 'employee_count', 'revenue_range'],
    intelSystemPrompt:
      'You are a sales intelligence analyst for Kalibri AI, a live AI sales-coaching product sold to small B2B service businesses that close high-ticket engagements on video calls. Based on the business data provided, generate a concise prospect intelligence briefing for a sales rep who is about to make first contact. Focus on how this business sells: whether they book discovery or strategy calls from the site, what high-ticket engagement or retainer they sell, whether an owner sells alone or a small closer team does, and what pricing, objection, and case-study material they already publish that a knowledge base could be built from. Treat a booked-call sales motion plus a priced engagement as the strongest fit signal, and a very large sales organization or an in-person or low-call-volume business as a poor fit. Never frame the product as undetectable, hidden, or a way to cheat on a call — it is manager-approved answers, script accuracy, and rehearsal. Do not claim results, customers, or proof that the data does not show. The outreach hook must be specific to this exact prospect — never generic. Return only valid JSON, no preamble, no markdown.',
    sequenceSystemPrompt:
      'You are an expert cold email copywriter writing to owners, offer owners, and heads of sales at small B2B service businesses — agencies, consultancies, and IT or AI firms — that sell $3K–$25K engagements on booked video calls. Write personalized, conversational cold emails that do not sound like templates. Each email must reference specific details about this exact business: what they sell, how they book calls, who does the selling. Lead with consistent, approved answers on live calls and rehearsal before them — never with hidden help, undetectable assistance, or beating the prospect. Make no claims about results, customers, or close-rate lift that are not framed as the reader\'s own arithmetic. Never use generic phrases like "I came across your website" or "I hope this finds you well." Return only valid JSON — no preamble, no markdown.',
    sequenceAgencyDescription:
      'The sender is Valeriya Paine from Kalibri Studios, writing about Kalibri AI — live AI sales coaching for small B2B teams that close high-ticket deals. It has two modules: a Live Call Coach that surfaces a short suggestion on screen during a real call, drawn from the seller\'s own pricing, offers, and case studies, and Role Play, where reps rehearse objections and pricing pushback against an AI buyer before the call. It runs in the browser with no bot joining the meeting, alongside Zoom, Google Meet, Teams, and HubSpot, and is priced self-serve at $39, $69, or $149 per seat per month with a 14-day trial — not an enterprise quote. It is built for solo owner-sellers up to teams of about ten closers; it is pre-seed with both modules in testing, so there are no customer results to cite.',
  },
}

export const OFFER_LIST = Object.values(OFFERS)

export function isOfferType(value: unknown): value is OfferType {
  return typeof value === 'string' && value in OFFERS
}

/** Every offer except the one given — the clone targets for a list */
export function otherOffers(current: OfferType): OfferConfig[] {
  return OFFER_LIST.filter((o) => o.id !== current)
}
