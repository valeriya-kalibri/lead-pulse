import Anthropic from '@anthropic-ai/sdk'
import * as cheerio from 'cheerio'
import type { Qualification, YesNoUnknown } from '@/types'

/**
 * Qualification pass — answers the questions keyword matching cannot:
 * what they sell, what it costs, whether deals close on calls, and whether
 * anyone besides the owner is selling. Reads the prospect's own pages and
 * extracts structured facts. Runs only for prospects that clear the
 * pre-filter, so an obvious miss never costs a model call.
 */

const QUALIFY_MODEL = process.env.QUALIFY_MODEL ?? 'claude-haiku-5-5'
// Generous budget: the model may emit a thinking block before the JSON, and a
// response truncated mid-thought yields no text block at all.
const MAX_TOKENS = 2500
const MAX_PAGES = 4
const PAGE_CHARS = 3500

/** Titles that prove a dedicated sales function exists, not just an owner who sells */
const SALES_TITLE_RE =
  /\b(account executive|ae\b|sales|closer|business development|bdr|sdr|revenue|partnerships lead)\b/i

export function hasSalesTitle(titles: (string | null | undefined)[]): string | null {
  for (const t of titles) {
    if (t && SALES_TITLE_RE.test(t)) return t
  }
  return null
}

// Page slugs worth reading, in priority order — pricing and services carry the offer,
// team and careers carry the sales-team answer.
const PAGE_PATTERNS: RegExp[] = [
  /\/(pricing|plans|packages|investment|rates)(\/|$|\?)/i,
  /\/(services|what-we-do|solutions|offer|programs?)(\/|$|\?)/i,
  /\/(about|who-we-are|our-story)(\/|$|\?)/i,
  /\/(team|our-team|people|leadership)(\/|$|\?)/i,
  /\/(careers|jobs|hiring|join-us|work-with-us)(\/|$|\?)/i,
  /\/(case-stud|results|portfolio|clients)/i,
]

async function fetchPageText(url: string, maxChars = PAGE_CHARS): Promise<string> {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 8_000)
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LeadPulse/1.0)' },
      redirect: 'follow',
    })
    clearTimeout(t)
    if (!res.ok) return ''
    const html = await res.text()
    const $ = cheerio.load(html)
    $('script, style, nav, noscript, svg').remove()
    return $('main, article, body').first().text().replace(/\s+/g, ' ').trim().slice(0, maxChars)
  } catch {
    return ''
  }
}

/** Pick the most informative internal pages the site actually links to */
export function findQualificationPages(baseUrl: string, homeHtml: string): string[] {
  let origin: string
  try {
    origin = new URL(baseUrl).origin
  } catch {
    return []
  }

  const $ = cheerio.load(homeHtml)
  const hrefs = new Set<string>()
  $('a[href]').each((_, el) => {
    const raw = $(el).attr('href')
    if (!raw) return
    try {
      const u = new URL(raw, origin)
      if (u.origin !== origin) return
      u.hash = ''
      hrefs.add(u.toString())
    } catch {
      /* skip unparseable href */
    }
  })

  // Prefer the canonical hub page over a deep sub-page: /services beats
  // /services/saas-content-for-fintech, which describes one offer out of many.
  const depth = (u: string) => new URL(u).pathname.replace(/\/$/, '').split('/').filter(Boolean).length

  const picked: string[] = []
  for (const pattern of PAGE_PATTERNS) {
    if (picked.length >= MAX_PAGES) break
    const matches = [...hrefs]
      .filter((h) => pattern.test(h) && !picked.includes(h))
      .sort((a, b) => depth(a) - depth(b) || a.length - b.length)
    if (matches[0]) picked.push(matches[0])
  }
  return picked
}

/** Cheap gate — skip the model call for prospects that are clearly out of the ICP */
export function shouldQualify(signals: {
  hasOnlineBooking: YesNoUnknown | null
  hasContactForm: YesNoUnknown | null
  services: string[]
  crmPlatform: string | null
  employeeCount: string | null
  teamTitles: string[] | null
}): boolean {
  const { hasOnlineBooking, hasContactForm, services, crmPlatform, employeeCount, teamTitles } =
    signals

  // Enterprise sales org — out of the self-serve, seat-priced ICP
  if (employeeCount && employeeCount.includes('50+')) return false

  // A sales title in the contact list is enough on its own
  if (hasSalesTitle(teamTitles ?? [])) return true

  // Otherwise require at least one sign of a B2B sales motion
  return (
    hasOnlineBooking === 'yes' ||
    services.length > 0 ||
    Boolean(crmPlatform) ||
    hasContactForm === 'yes'
  )
}

const SYSTEM_PROMPT = `You are a B2B sales researcher qualifying a prospect from their own website. You are given text from the prospect's pages. Extract only what the text supports.

Rules:
- Never invent a price, a team, or an offer. If the pages do not say, use null, "unknown", or "unclear".
- price_band is about the typical engagement a buyer pays, not add-ons: under_3k, 3k_25k, over_25k, or unknown.
- sells_on_calls is true only with evidence: a booking link, "book a call", "schedule a consultation", a contact-for-quote pricing model, or a described sales process.
- has_sales_team is true only with evidence of someone other than the owner selling: named sales staff, a sales job posting, "our team of closers", "talk to one of our strategists". An owner who sells alone is false.
- material_to_upload lists the kinds of material the site publishes that a sales knowledge base could be built from: published pricing, case studies, FAQ, objection or process content, service one-pagers.
- pain_signals are concrete, evidenced frictions in how they sell — for example hiring closers right now, no published pricing, a long service menu with no clear entry offer, a generic contact form as the only path to a conversation.
- disqualifiers may only contain these exact strings: b2c, enterprise_procurement, in_person_only, no_sales_conversation, nothing_to_upload.
- confidence reflects how much the pages actually told you.

Return only valid JSON. No preamble, no markdown.`

interface QualifyInput {
  websiteUrl: string
  businessName: string | null
  employeeCount: string | null
  revenueRange: string | null
  teamTitles: string[] | null
  /** Homepage HTML, reused when the caller already has it */
  homeHtml?: string
}

export async function qualifyProspect(input: QualifyInput): Promise<Qualification | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null

  const base = input.websiteUrl.replace(/\/$/, '')
  const homeHtml = input.homeHtml ?? ''
  const homeText = homeHtml
    ? (() => {
        const $ = cheerio.load(homeHtml)
        $('script, style, noscript, svg').remove()
        return $('main, article, body').first().text().replace(/\s+/g, ' ').trim().slice(0, PAGE_CHARS)
      })()
    : await fetchPageText(base)

  if (!homeText) {
    console.error(`[qualify] no readable homepage text for ${input.websiteUrl} — skipped`)
    return null
  }

  // Nav links are the reliable path; when a site's nav gives us nothing (JS nav,
  // unusual labels, one-pager) fall back to probing the conventional paths.
  let pageUrls = homeHtml ? findQualificationPages(base, homeHtml) : []
  if (pageUrls.length === 0) {
    const probes = ['/pricing', '/services', '/about', '/team']
    const probed = await Promise.all(
      probes.map(async (path) => ((await fetchPageText(`${base}${path}`, 200)) ? `${base}${path}` : null))
    )
    pageUrls = probed.filter((u): u is string => Boolean(u)).slice(0, MAX_PAGES)
  }
  const pageTexts = await Promise.all(pageUrls.map((u) => fetchPageText(u)))

  const pagesBlock = pageUrls
    .map((u, i) => (pageTexts[i] ? `--- ${u} ---\n${pageTexts[i]}` : null))
    .filter(Boolean)
    .join('\n\n')

  const knownSalesTitle = hasSalesTitle(input.teamTitles ?? [])

  const userMessage = `Business: ${input.businessName ?? 'unknown'}
Website: ${input.websiteUrl}
Employee count (from the contact database): ${input.employeeCount ?? 'unknown'}
Annual revenue (from the contact database): ${input.revenueRange ?? 'unknown'}
Contact titles on file for this company: ${(input.teamTitles ?? []).join(', ') || 'none'}

--- homepage ---
${homeText}

${pagesBlock || '(no other pages found)'}

Return a JSON object with exactly these fields:
{
  "what_they_sell": "their offer as a short phrase in their own terms, 12 words maximum, e.g. 'SEO retainers for SaaS brands' — not a list of every service, or null",
  "offer_model": "retainer | project | productized | hourly | subscription | unclear",
  "price_band": "under_3k | 3k_25k | over_25k | unknown",
  "price_evidence": "the price text found on the page, quoted, or null",
  "sells_on_calls": true | false | null,
  "call_evidence": "what shows it, or null",
  "has_sales_team": true | false | null,
  "sales_team_evidence": "what shows it, or null",
  "team_size_estimate": "e.g. 'about 8 people on the team page', or null",
  "material_to_upload": ["published pricing", "case studies"],
  "pain_signals": ["hiring two closers right now"],
  "disqualifiers": [],
  "fit_summary": "two sentences on how they sell and who sells it",
  "confidence": "high | medium | low"
}`

  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const msg = await anthropic.messages.create({
      model: QUALIFY_MODEL,
      max_tokens: MAX_TOKENS,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userMessage }],
    })

    // Never assume content[0] is the answer — a thinking block can precede it
    const block = msg.content.find((c) => c.type === 'text')
    if (!block || block.type !== 'text') {
      console.error(
        `[qualify] no text block for ${input.websiteUrl} (stop_reason: ${msg.stop_reason}, blocks: ${msg.content
          .map((c) => c.type)
          .join(',')})`
      )
      return null
    }
    const raw = block.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    const parsed = JSON.parse(raw) as Partial<Qualification>

    const qualification: Qualification = {
      what_they_sell: parsed.what_they_sell ?? null,
      offer_model: parsed.offer_model ?? 'unclear',
      price_band: parsed.price_band ?? 'unknown',
      price_evidence: parsed.price_evidence ?? null,
      sells_on_calls: parsed.sells_on_calls ?? null,
      call_evidence: parsed.call_evidence ?? null,
      // A sales title in the contact database outranks anything inferred from the site
      has_sales_team: knownSalesTitle ? true : parsed.has_sales_team ?? null,
      sales_team_evidence: knownSalesTitle
        ? `Contact on file with the title "${knownSalesTitle}"`
        : parsed.sales_team_evidence ?? null,
      team_size_estimate: parsed.team_size_estimate ?? null,
      material_to_upload: parsed.material_to_upload ?? [],
      pain_signals: parsed.pain_signals ?? [],
      disqualifiers: parsed.disqualifiers ?? [],
      fit_summary: parsed.fit_summary ?? '',
      confidence: parsed.confidence ?? 'low',
      pages_read: [base, ...pageUrls.filter((_, i) => pageTexts[i])],
    }
    return qualification
  } catch (err) {
    console.error(`[qualify] failed for ${input.websiteUrl}:`, err instanceof Error ? err.message : err)
    return null
  }
}
