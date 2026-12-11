import type { Score, OfferType, Qualification } from '@/types'

export interface ScoreResult {
  score: Score
  score_reason: string
  outreach_hook: string
}

/**
 * Criterion keys drifted: the criteria checklist uses 'crm_emr', older offer configs used
 * 'crm_emr_platform'. Lists saved under either spelling must score the same.
 */
function hasCriterion(criteria: string[], ...keys: string[]): boolean {
  return keys.some((k) => criteria.includes(k))
}

// ─── Lead Capture helpers ─────────────────────────────────────────────────────

// contact_form criterion scores on !hasOnlineBooking:
//   they lack proper automated booking capture → high opportunity
// online_booking is informational only (column + filter), not a scoring signal
const LC_SCORING_CRITERIA = ['chatbot', 'services', 'contact_form'] as const

function scoreLeadCapture(params: {
  hasChat: 'yes' | 'no' | 'unknown'
  chatPlatform: string | null
  hasOnlineBooking: 'yes' | 'no' | 'unknown'
  hasContactForm: 'yes' | 'no' | 'unknown'
  highTicketServices: string[]
  criteria: string[]
}): ScoreResult {
  const { hasChat, chatPlatform, hasOnlineBooking, hasContactForm, highTicketServices, criteria } =
    params
  const noChat = hasChat === 'no'
  const hasServices = highTicketServices.length > 0
  // contact_form positive signal = they lack confirmed booking (opportunity for better lead capture)
  const needsCapture = hasOnlineBooking !== 'yes'

  const activeScoringCriteria = LC_SCORING_CRITERIA.filter((c) => criteria.includes(c))
  const total = activeScoringCriteria.length

  if (total === 0) {
    return {
      score: 'cold',
      score_reason: 'No scoring criteria selected',
      outreach_hook: 'Unable to score — no criteria configured',
    }
  }

  // Chatbot already present → always Cold regardless of other signals
  if (criteria.includes('chatbot') && hasChat === 'yes') {
    return {
      score: 'cold',
      score_reason: `Already using ${chatPlatform ?? 'a chatbot'}`,
      outreach_hook: `Already using ${chatPlatform ?? 'a chatbot'} — low priority`,
    }
  }

  const factMap: Record<string, boolean> = {
    chatbot: noChat,
    services: hasServices,
    contact_form: needsCapture,
  }

  const positiveCount = activeScoringCriteria.filter((c) => factMap[c]).length

  // Build human-readable signal list
  const positiveReasons: string[] = []
  if (criteria.includes('chatbot') && noChat) positiveReasons.push('no chatbot')
  if (criteria.includes('services') && hasServices)
    positiveReasons.push(`offers ${highTicketServices[0]}`)
  if (criteria.includes('contact_form')) {
    if (hasContactForm === 'yes' && hasOnlineBooking !== 'yes')
      positiveReasons.push('has contact form but no booking widget')
    else if (hasContactForm !== 'yes' && hasOnlineBooking !== 'yes')
      positiveReasons.push('no lead capture of any kind')
    else if (hasOnlineBooking === 'yes')
      positiveReasons.push('has online booking — some capture in place')
  }

  if (positiveCount === total) {
    const serviceSnippet = highTicketServices.slice(0, 2).join(' and ')
    let hook: string
    if (criteria.includes('contact_form') && hasContactForm === 'yes' && hasOnlineBooking !== 'yes') {
      hook = serviceSnippet
        ? `Has contact form but no booking widget — ${serviceSnippet} — replace with chatbot`
        : `Has contact form but no booking widget — prime chatbot candidate`
    } else if (
      criteria.includes('contact_form') &&
      hasContactForm !== 'yes' &&
      hasOnlineBooking !== 'yes'
    ) {
      hook = serviceSnippet
        ? `Completely uncovered — no chatbot, no booking, no form — ${serviceSnippet} suite`
        : `No lead capture at all — completely uncovered`
    } else {
      hook = serviceSnippet
        ? `No chatbot detected — ${serviceSnippet} suite present — perfect fit`
        : `Strong prospect — ${positiveReasons.join(', ')}`
    }
    return {
      score: 'hot',
      score_reason: positiveReasons.join(', ') || 'All selected criteria met',
      outreach_hook: hook,
    }
  }

  if (positiveCount >= Math.ceil(total / 2) && positiveCount > 0) {
    return {
      score: 'warm',
      score_reason: positiveReasons.join(', ') || 'Partial criteria met',
      outreach_hook: `Solid prospect — ${positiveReasons.join(', ')} — worth a conversation`,
    }
  }

  return {
    score: 'cold',
    score_reason: 'Limited signals of high-value intent',
    outreach_hook: 'Low signal prospect — save for nurture sequence',
  }
}

// ─── Business Analytics helpers ───────────────────────────────────────────────

function isBasicAnalytics(platform: string | null): boolean {
  if (!platform) return true
  const p = platform.toLowerCase()
  // Only basic GA / GTM — not yet using real BI tools
  return (
    p === 'google analytics' ||
    p === 'google tag manager' ||
    p.replace(/,\s*/g, ' ') === 'google analytics google tag manager' ||
    p.replace(/,\s*/g, ' ') === 'google tag manager google analytics'
  )
}

function isAdvancedAnalytics(platform: string | null): boolean {
  if (!platform) return false
  const p = platform.toLowerCase()
  return (
    p.includes('mixpanel') ||
    p.includes('hotjar') ||
    p.includes('segment') ||
    p.includes('amplitude') ||
    p.includes('heap')
  )
}

function isHighRevenue(revenueRange: string | null): boolean {
  if (!revenueRange) return false
  return revenueRange.includes('$1M') || revenueRange.includes('$5M')
}

function isMediumRevenue(revenueRange: string | null): boolean {
  if (!revenueRange) return false
  return revenueRange.includes('$500K')
}

function scoreBusinessAnalytics(params: {
  analyticsPlatform: string | null
  locationCount: number | null
  isMultiLocation: boolean | null
  revenueRange: string | null
  employeeCount: string | null
  crmEmrPlatform: string | null
  criteria: string[]
}): ScoreResult {
  const {
    analyticsPlatform,
    locationCount,
    isMultiLocation,
    revenueRange,
    crmEmrPlatform,
    criteria,
  } = params

  const isMulti = isMultiLocation === true || (locationCount !== null && locationCount > 1)
  const locationStr =
    locationCount && locationCount > 1 ? `${locationCount} locations` : 'multiple locations'
  const basicAnalytics = isBasicAnalytics(analyticsPlatform)
  const advancedAnalytics = isAdvancedAnalytics(analyticsPlatform)
  const highRevenue = isHighRevenue(revenueRange)
  const medRevenue = isMediumRevenue(revenueRange)
  const hasCrmEmr = Boolean(crmEmrPlatform)

  // COLD — already data-forward with advanced BI tools
  if (criteria.includes('analytics') && advancedAnalytics) {
    return {
      score: 'cold',
      score_reason: `Already using ${analyticsPlatform} — data-forward, harder sell`,
      outreach_hook: `Already using ${analyticsPlatform} — deprioritize for analytics pitch`,
    }
  }

  // HOT — multi-location with no reporting layer beyond basic analytics
  if (criteria.includes('locations') && isMulti && basicAnalytics) {
    return {
      score: 'hot',
      score_reason: `${locationStr} with no reporting layer beyond ${analyticsPlatform ?? 'basic analytics'}`,
      outreach_hook: `Running ${locationStr} with no unified reporting layer — making decisions blind`,
    }
  }

  // HOT — high revenue, basic or no analytics
  if (criteria.includes('revenue_range') && highRevenue && basicAnalytics) {
    return {
      score: 'hot',
      score_reason: `${revenueRange} revenue with only ${analyticsPlatform ?? 'no analytics'} — significant data blind spot`,
      outreach_hook: `At ${revenueRange} in revenue with only ${analyticsPlatform ?? 'no analytics'} — flying blind on what drives growth`,
    }
  }

  // WARM — medium revenue, basic analytics
  if (medRevenue && basicAnalytics) {
    return {
      score: 'warm',
      score_reason: `${revenueRange} revenue with basic analytics — likely outgrowing current reporting`,
      outreach_hook: `${revenueRange} revenue with only basic analytics — worth a conversation`,
    }
  }

  // WARM — has CRM/EMR platform, data trapped inside, no analytics layer on top
  if (hasCriterion(criteria, 'crm_emr', 'crm_emr_platform') && hasCrmEmr && basicAnalytics) {
    return {
      score: 'warm',
      score_reason: `Using ${crmEmrPlatform} with no analytics layer — data trapped in the platform`,
      outreach_hook: `${crmEmrPlatform} holds all your business data — no layer to surface what it means`,
    }
  }

  // WARM — multi-location but has partial analytics (not advanced, not basic)
  if (criteria.includes('locations') && isMulti && !basicAnalytics && !advancedAnalytics) {
    return {
      score: 'warm',
      score_reason: `${locationStr} with partial analytics coverage — unified view likely missing`,
      outreach_hook: `${locationStr} with partial analytics coverage — no unified view across sites`,
    }
  }

  return {
    score: 'cold',
    score_reason: 'Limited signals of analytics fit',
    outreach_hook: 'Low fit for analytics pitch — save for other offer',
  }
}

// ─── Sales Coaching (Kalibri AI) helpers ──────────────────────────────────────

// The ICP sells $3K–$25K engagements on booked video calls: a solo owner-seller
// up to a team of ~10 closers. Enterprise sales orgs are out of scope.
const CALL_BOOKING_PLATFORMS = ['calendly', 'acuity', 'hubspot', 'chili piper', 'savvycal']

function isSmallSellingTeam(employeeCount: string | null): boolean {
  if (!employeeCount) return false
  return employeeCount.includes('1-5') || employeeCount.includes('6-15')
}

function isEnterpriseTeam(employeeCount: string | null): boolean {
  if (!employeeCount) return false
  return employeeCount.includes('50+')
}

/** Hooks read as one line — keep the offer phrase short even if the model ran long */
function shortOffer(phrase: string | null): string {
  if (!phrase) return 'their service'
  const clean = phrase.trim().replace(/\.$/, '')
  const words = clean.split(/\s+/)
  return words.length > 14 ? `${words.slice(0, 14).join(' ')}…` : clean
}

/**
 * Scores from the qualification pass — real facts beat keyword hits, so this runs
 * first whenever a qualification exists for the prospect. Evidence strings go in
 * score_reason; hooks stay readable prose.
 */
function scoreSalesCoachingFromQualification(q: Qualification): ScoreResult {
  const sells = shortOffer(q.what_they_sell)
  const priceQualifies = q.price_band === '3k_25k' || q.price_band === 'over_25k'
  const hasMaterial = q.material_to_upload.length > 0

  const blocking = q.disqualifiers.filter((d) => d !== 'nothing_to_upload')
  if (blocking.length > 0 || q.price_band === 'under_3k') {
    const reason =
      q.price_band === 'under_3k' && blocking.length === 0
        ? 'Engagements under $3K — too small for a seat-priced coaching tool'
        : `Disqualified: ${blocking.join(', ')}`
    return {
      score: 'cold',
      score_reason: reason,
      outreach_hook: 'Outside the ICP — skip',
    }
  }

  // HOT — sells on calls, and either a team is doing it or the engagement is priced in band
  if (q.sells_on_calls === true && (q.has_sales_team === true || priceQualifies)) {
    const evidence = q.has_sales_team
      ? q.sales_team_evidence ?? 'sales staff on file'
      : 'owner sells'
    const priceBit = q.price_evidence ? ` at ${q.price_evidence}` : ''
    const materialBit = hasMaterial ? `; publishes ${q.material_to_upload.slice(0, 2).join(', ')}` : ''
    return {
      score: 'hot',
      score_reason: `Sells ${sells}${priceBit} on booked calls — ${evidence}${materialBit}`,
      outreach_hook: q.has_sales_team
        ? `Every ${sells} deal rides on one live call, and whoever takes it has no coach in the room`
        : `You close ${sells}${priceBit} on calls you take yourself — one missed pricing answer is the whole deal`,
    }
  }

  // WARM — sells on calls, but the offer or the team is still unproven
  if (q.sells_on_calls === true) {
    return {
      score: 'warm',
      score_reason: `Sells ${sells} on calls — price band ${q.price_band.replace(/_/g, ' ')}, sales team unconfirmed`,
      outreach_hook: `Books calls to sell ${sells} — worth confirming deal size and who takes those calls`,
    }
  }

  // WARM — a sales team exists, or a priced in-band engagement, even without a visible booking path
  if (q.has_sales_team === true || priceQualifies) {
    return {
      score: 'warm',
      score_reason: q.has_sales_team
        ? `Has people selling (${q.sales_team_evidence ?? 'sales staff on file'}) — no booking path found on the site`
        : `${sells} priced in band (${q.price_evidence ?? q.price_band}) — sales motion not visible on the site`,
      outreach_hook: `They sell ${sells} — the close still happens in a conversation, just not one booked from the site`,
    }
  }

  return {
    score: 'cold',
    score_reason: q.fit_summary || 'No evidence of a high-ticket offer sold in live conversations',
    outreach_hook: 'No booked-call sales motion found — low fit for live call coaching',
  }
}

function scoreSalesCoaching(params: {
  hasOnlineBooking: 'yes' | 'no' | 'unknown'
  hasContactForm: 'yes' | 'no' | 'unknown'
  highTicketServices: string[]
  crmPlatform: string | null
  crmEmrPlatform: string | null
  employeeCount: string | null
  revenueRange: string | null
  criteria: string[]
  qualification: Qualification | null
}): ScoreResult {
  const {
    hasOnlineBooking,
    highTicketServices,
    crmPlatform,
    crmEmrPlatform,
    employeeCount,
    criteria,
    qualification,
  } = params

  if (qualification) return scoreSalesCoachingFromQualification(qualification)

  const booksCalls = hasOnlineBooking === 'yes'
  const hasServices = highTicketServices.length > 0
  const serviceSnippet = highTicketServices.slice(0, 2).join(' and ')
  // Calendly / Acuity / HubSpot meetings on a B2B service site = a booked sales call motion
  const bookingTool = [crmEmrPlatform, crmPlatform]
    .filter((p): p is string => Boolean(p))
    .find((p) => CALL_BOOKING_PLATFORMS.some((t) => p.toLowerCase().includes(t))) ?? null
  const runsPipeline = Boolean(crmPlatform)
  const smallTeam = isSmallSellingTeam(employeeCount)

  // COLD — enterprise sales org: procurement, custom contracts, out of ICP
  if (criteria.includes('employee_count') && isEnterpriseTeam(employeeCount)) {
    return {
      score: 'cold',
      score_reason: `${employeeCount} employees — enterprise sales org, outside the small-team ICP`,
      outreach_hook: 'Too large for a self-serve seat-priced coaching tool — deprioritize',
    }
  }

  // HOT — books sales calls AND sells a named high-ticket engagement
  if (criteria.includes('online_booking') && booksCalls && hasServices) {
    const bookingLabel = bookingTool ?? 'an online booking link'
    return {
      score: 'hot',
      score_reason: `Books calls via ${bookingLabel} and sells ${serviceSnippet} — closes high-ticket work on live calls`,
      outreach_hook: `Every ${serviceSnippet} deal is won or lost on the call they book through ${bookingLabel} — no coach in the room`,
    }
  }

  // HOT — books calls, runs a CRM pipeline, small enough to be a seat-priced buyer
  if (criteria.includes('online_booking') && booksCalls && runsPipeline && smallTeam) {
    return {
      score: 'hot',
      score_reason: `Books calls and runs ${crmPlatform} with ${employeeCount} employees — small closer team selling live`,
      outreach_hook: `Running ${crmPlatform} and booking calls with a team of ${employeeCount} — every pricing answer is ad-libbed`,
    }
  }

  // WARM — books calls, but no priced engagement or pipeline signal yet
  if (criteria.includes('online_booking') && booksCalls) {
    return {
      score: 'warm',
      score_reason: 'Books calls from the site — sells live, offer detail unconfirmed',
      outreach_hook: 'Books calls straight from the site — worth confirming what they close on them',
    }
  }

  // WARM — high-ticket engagement language plus a CRM, but no booking link detected
  if (criteria.includes('services') && hasServices && runsPipeline) {
    return {
      score: 'warm',
      score_reason: `Sells ${serviceSnippet} and runs ${crmPlatform} — likely closing on calls booked elsewhere`,
      outreach_hook: `Sells ${serviceSnippet} through ${crmPlatform} — the close still happens on a call`,
    }
  }

  // WARM — high-ticket engagement language alone
  if (criteria.includes('services') && hasServices) {
    return {
      score: 'warm',
      score_reason: `Sells ${serviceSnippet} — high-ticket offer, sales motion unconfirmed`,
      outreach_hook: `Sells ${serviceSnippet} — confirm whether deals close on live calls`,
    }
  }

  return {
    score: 'cold',
    score_reason: 'No booked-call sales motion or high-ticket engagement detected',
    outreach_hook: 'No sign they sell on booked calls — low fit for live call coaching',
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function scoreProspect(params: {
  hasChat: 'yes' | 'no' | 'unknown'
  chatPlatform: string | null
  hasOnlineBooking: 'yes' | 'no' | 'unknown'
  hasContactForm: 'yes' | 'no' | 'unknown'
  highTicketServices: string[]
  analyticsPlatform?: string | null
  locationCount?: number | null
  isMultiLocation?: boolean | null
  revenueRange?: string | null
  employeeCount?: string | null
  crmEmrPlatform?: string | null
  crmPlatform?: string | null
  qualification?: Qualification | null
  criteria: string[]
  offerType?: OfferType
}): ScoreResult {
  const offerType = params.offerType ?? 'lead_capture'

  if (offerType === 'sales_coaching') {
    return scoreSalesCoaching({
      hasOnlineBooking: params.hasOnlineBooking,
      hasContactForm: params.hasContactForm,
      highTicketServices: params.highTicketServices,
      crmPlatform: params.crmPlatform ?? null,
      crmEmrPlatform: params.crmEmrPlatform ?? null,
      employeeCount: params.employeeCount ?? null,
      revenueRange: params.revenueRange ?? null,
      criteria: params.criteria,
      qualification: params.qualification ?? null,
    })
  }

  if (offerType === 'business_analytics') {
    return scoreBusinessAnalytics({
      analyticsPlatform: params.analyticsPlatform ?? null,
      locationCount: params.locationCount ?? null,
      isMultiLocation: params.isMultiLocation ?? null,
      revenueRange: params.revenueRange ?? null,
      employeeCount: params.employeeCount ?? null,
      crmEmrPlatform: params.crmEmrPlatform ?? null,
      criteria: params.criteria,
    })
  }

  return scoreLeadCapture({
    hasChat: params.hasChat,
    chatPlatform: params.chatPlatform,
    hasOnlineBooking: params.hasOnlineBooking,
    hasContactForm: params.hasContactForm,
    highTicketServices: params.highTicketServices,
    criteria: params.criteria,
  })
}
