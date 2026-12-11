import { NextRequest, NextResponse, after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { parseCSV, type ParsedRow } from '@/lib/csv'
import { ALL_CRITERIA } from '@/lib/criteria'
import { processJob } from '@/lib/scraper/processJob'
import { isOfferType } from '@/lib/offers'
import type { OfferType } from '@/types'

export const maxDuration = 300

const STARTER_MONTHLY_LIMIT = 250

// Contact priority tiers for deduplication — lower number wins.
// Goal: reach the person who controls the budget, not the clinical lead.
function contactTier(jobTitle?: string): number {
  const t = (jobTitle ?? '').toLowerCase()
  if (/owner|founder|co-owner|co owner|partner/.test(t)) return 1
  if (/ceo|chief executive|president|principal/.test(t)) return 2
  if (/medical director|clinical director|cmo|chief medical/.test(t)) return 3
  if (/practice manager|operations manager|office manager/.test(t)) return 4
  return 5
}

// For each unique URL, pick the single highest-priority contact.
// Tiebreakers: business email > personal only, then has phone, then first encountered.
function pickBestContacts(rows: ParsedRow[]): ParsedRow[] {
  const best = new Map<string, ParsedRow>()
  for (const row of rows) {
    const key = row.url.toLowerCase().replace(/\/$/, '')
    const current = best.get(key)
    if (!current) { best.set(key, row); continue }

    const tierRow = contactTier(row.job_title)
    const tierCurrent = contactTier(current.job_title)
    if (tierRow < tierCurrent) { best.set(key, row); continue }
    if (tierRow > tierCurrent) continue

    // Same tier — tiebreak 1: business email
    if (row.has_business_email && !current.has_business_email) { best.set(key, row); continue }
    if (!row.has_business_email && current.has_business_email) continue

    // Tiebreak 2: has phone
    if (row.phone && !current.phone) { best.set(key, row); continue }
  }
  return Array.from(best.values())
}

async function getCurrentMonthUsage(supabase: ReturnType<typeof createServiceClient>, userId: string) {
  const month = new Date().toISOString().slice(0, 7)
  const { data } = await supabase
    .from('usage')
    .select('id, prospects_scraped')
    .eq('user_id', userId)
    .eq('month', month)
    .single()
  return { month, usage: data }
}

export async function POST(req: NextRequest) {
  const supabaseAuth = await createClient()
  const {
    data: { user },
  } = await supabaseAuth.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const db = createServiceClient()

  const { data: profile } = await db.from('profiles').select('plan').eq('id', user.id).single()
  const plan = profile?.plan ?? 'starter'

  if (plan === 'starter') {
    const { usage } = await getCurrentMonthUsage(db, user.id)
    if ((usage?.prospects_scraped ?? 0) >= STARTER_MONTHLY_LIMIT) {
      return NextResponse.json(
        { error: 'Monthly prospect limit reached. Upgrade to Pro for unlimited prospecting.' },
        { status: 402 }
      )
    }
  }

  const formData = await req.formData()
  const name = formData.get('name') as string
  const industryName = formData.get('industry_name') as string
  const industryTemplateId = formData.get('industry_template_id') as string
  const keywordsRaw = formData.get('keywords') as string
  const criteriaRaw = formData.get('criteria') as string
  const offerTypeRaw = formData.get('offer_type') as string | null
  const offerType: OfferType = isOfferType(offerTypeRaw) ? offerTypeRaw : 'lead_capture'
  const csvFile = formData.get('csv') as File | null

  if (!name || !csvFile) {
    return NextResponse.json({ error: 'Missing required fields: name and csv' }, { status: 400 })
  }

  const keywords: string[] = (() => {
    try { return JSON.parse(keywordsRaw) } catch { return [] }
  })()

  const criteria: string[] = (() => {
    try { return JSON.parse(criteriaRaw) } catch { return ALL_CRITERIA }
  })()

  const csvText = await csvFile.text()
  const rows = parseCSV(csvText)

  if (rows.length === 0) {
    return NextResponse.json({ error: 'No valid URLs found in CSV' }, { status: 400 })
  }

  const allowedRows = plan === 'starter'
    ? (() => {
        const remaining = STARTER_MONTHLY_LIMIT
        return rows.slice(0, remaining)
      })()
    : rows

  // Every title seen per company, before dedupe throws the other rows away.
  // A sales title here is direct evidence the prospect runs a sales team.
  const titlesByUrl = new Map<string, string[]>()
  for (const row of allowedRows) {
    if (!row.job_title) continue
    const key = row.url.toLowerCase().replace(/\/$/, '')
    const titles = titlesByUrl.get(key) ?? []
    if (!titles.includes(row.job_title)) titles.push(row.job_title)
    titlesByUrl.set(key, titles)
  }

  // Deduplicate by URL — keep the highest-priority contact per company
  const prospectInserts = pickBestContacts(allowedRows)
    .map((row) => ({
      list_id: '', // filled after list is created
      user_id: user.id,
      website_url: row.url,
      business_name: row.business_name || null,
      employee_count: row.employee_count || null,
      revenue_range: row.revenue_range || null,
      contact_name: row.contact_name || null,
      job_title: row.job_title || null,
      team_titles: titlesByUrl.get(row.url.toLowerCase().replace(/\/$/, '')) ?? null,
      phone: row.phone || null,
      email: row.email || null,
      city: row.city || null,
      state: row.state || null,
      scrape_status: 'pending' as const,
    }))

  const { data: list, error: listErr } = await db
    .from('prospect_lists')
    .insert({
      user_id: user.id,
      name,
      industry_name: industryName || null,
      industry_template_id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(industryTemplateId)
        ? industryTemplateId
        : null,
      service_keywords: keywords,
      selected_criteria: criteria,
      offer_type: offerType,
      status: 'processing',
      total_prospects: prospectInserts.length,
    })
    .select('id')
    .single()

  if (listErr || !list) {
    return NextResponse.json({ error: 'Failed to create list' }, { status: 500 })
  }

  const { error: insertError } = await db
    .from('prospects')
    .insert(prospectInserts.map((p) => ({ ...p, list_id: list.id })))

  if (insertError) {
    await db.from('prospect_lists').delete().eq('id', list.id)
    return NextResponse.json(
      { error: `Failed to import prospects: ${insertError.message}` },
      { status: 500 }
    )
  }

  const { data: job } = await db
    .from('scrape_jobs')
    .insert({
      list_id: list.id,
      user_id: user.id,
      total_urls: prospectInserts.length,
      processed_urls: 0,
      failed_urls: 0,
      status: 'running',
      started_at: new Date().toISOString(),
    })
    .select('id')
    .single()

  after(() => processJob(list.id, job!.id, user.id, keywords, criteria, db, plan === 'pro').catch(console.error))

  return NextResponse.json({ list_id: list.id, job_id: job?.id })
}

