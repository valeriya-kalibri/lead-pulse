import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getValidToken } from '@/lib/hubspot'
import { OFFERS, isOfferType } from '@/lib/offers'
import type { OfferType } from '@/types'

const HS_BASE = 'https://api.hubapi.com'

function extractDomain(url: string): string {
  try {
    const u = new URL(url.startsWith('http') ? url : `https://${url}`)
    return u.hostname.replace(/^www\./, '')
  } catch {
    return url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]
  }
}

function toUrl(domain: string): string {
  return domain.startsWith('http') ? domain : `https://${domain}`
}

// ── Batch helpers ──────────────────────────────────────────────────────────────

interface HsCompanyProps {
  id: string
  domain: string | null
  name: string | null
  city: string | null
  state: string | null
  employeeCount: string | null
  annualRevenue: string | null
}

async function batchReadCompanies(ids: string[], apiKey: string): Promise<HsCompanyProps[]> {
  const results: HsCompanyProps[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100)
    const res = await fetch(`${HS_BASE}/crm/v3/objects/companies/batch/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        properties: ['domain', 'name', 'city', 'state', 'numberofemployees', 'annualrevenue'],
        inputs: chunk.map((id) => ({ id })),
      }),
    })
    if (!res.ok) continue
    const data = await res.json()
    for (const r of data.results ?? []) {
      const p = r.properties ?? {}
      results.push({
        id: String(r.id),
        domain: p.domain ?? null,
        name: p.name ?? null,
        city: p.city ?? null,
        state: p.state ?? null,
        employeeCount: p.numberofemployees ?? null,
        annualRevenue: p.annualrevenue ?? null,
      })
    }
  }
  return results
}

// Up to MAX_CONTACTS_PER_COMPANY associated contacts per company. The first is the
// primary contact; the rest are read only for their job titles, which is how we tell
// whether the company has people selling other than the owner.
const MAX_CONTACTS_PER_COMPANY = 5

async function batchGetCompanyContacts(companyIds: string[], apiKey: string): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>() // companyId → contactIds
  for (let i = 0; i < companyIds.length; i += 100) {
    const chunk = companyIds.slice(i, i + 100)
    const res = await fetch(`${HS_BASE}/crm/v4/associations/companies/contacts/batch/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputs: chunk.map((id) => ({ id })) }),
    })
    if (!res.ok) continue
    const data = await res.json()
    for (const r of data.results ?? []) {
      const ids = (r.to ?? [])
        .map((t: { toObjectId?: unknown }) => (t.toObjectId ? String(t.toObjectId) : null))
        .filter((v: string | null): v is string => Boolean(v))
        .slice(0, MAX_CONTACTS_PER_COMPANY)
      if (ids.length > 0) map.set(String(r.from.id), ids)
    }
  }
  return map
}

interface HsContactProps {
  firstName: string | null
  lastName: string | null
  email: string | null
  phone: string | null
  jobTitle: string | null
}

async function batchReadContacts(ids: string[], apiKey: string): Promise<Map<string, HsContactProps>> {
  const map = new Map<string, HsContactProps>()
  const uniqueIds = [...new Set(ids)]
  for (let i = 0; i < uniqueIds.length; i += 100) {
    const chunk = uniqueIds.slice(i, i + 100)
    const res = await fetch(`${HS_BASE}/crm/v3/objects/contacts/batch/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        properties: ['firstname', 'lastname', 'email', 'phone', 'jobtitle'],
        inputs: chunk.map((id) => ({ id })),
      }),
    })
    if (!res.ok) continue
    const data = await res.json()
    for (const r of data.results ?? []) {
      const p = r.properties ?? {}
      map.set(String(r.id), {
        firstName: p.firstname ?? null,
        lastName: p.lastname ?? null,
        email: p.email ?? null,
        phone: p.phone ?? null,
        jobTitle: p.jobtitle ?? null,
      })
    }
  }
  return map
}

// ── Route ──────────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const db = createServiceClient()
  const body = await req.json().catch(() => null)
  const {
    userId,
    source,                    // 'hubspot_list' | 'leadpulse_list'
    hubspotListId,             // required for hubspot_list
    hubspotListName,           // required for hubspot_list (to name the new LP list)
    hubspotListObjectTypeId,   // '0-1' = contact list, '0-2' = company list
    industryTemplateId,        // optional for hubspot_list — stored on the new list
    industryName,              // optional for hubspot_list
    serviceKeywords,           // optional for hubspot_list (string[])
    selectedCriteria,          // optional for hubspot_list (string[])
    offerType,                 // required for hubspot_list — which Kalibri offer this list is for
    currentListId,             // required for leadpulse_list
    currentListName,           // required for leadpulse_list (leadpulse_list_name filter)
  } = body ?? {}

  if (!userId || !source) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }
  if (source === 'hubspot_list' && (!hubspotListId || !hubspotListName)) {
    return NextResponse.json({ error: 'Missing hubspotListId or hubspotListName' }, { status: 400 })
  }
  if (source === 'hubspot_list' && !isOfferType(offerType)) {
    return NextResponse.json(
      { error: 'Select which offer this list is being imported for' },
      { status: 400 }
    )
  }
  if (source === 'leadpulse_list' && (!currentListId || !currentListName)) {
    return NextResponse.json({ error: 'Missing currentListId or currentListName' }, { status: 400 })
  }

  const { data: profile } = await db
    .from('profiles')
    .select('hubspot_access_token, hubspot_refresh_token, hubspot_token_expires_at')
    .eq('id', userId)
    .single()

  let apiKey: string
  try {
    apiKey = await getValidToken(
      userId,
      profile ?? { hubspot_access_token: null, hubspot_refresh_token: null, hubspot_token_expires_at: null },
      db
    )
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'HubSpot not connected.' },
      { status: 400 }
    )
  }

  const hsHeaders = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }

  // ── Helper: fetch all member company IDs from a HubSpot list ────────────
  // Handles both contact lists (v1) and company lists (v3 memberships).

  async function fetchSegmentCompanyIds(listId: string, objectTypeId: string | null): Promise<string[]> {
    const contactIds: string[] = []
    const directCompanyIds: string[] = []

    if (objectTypeId === '0-2') {
      // Company list — v3 memberships endpoint
      let after: string | null = null
      while (true) {
        const res = await fetch(
          `${HS_BASE}/crm/v3/lists/${listId}/memberships?limit=100${after ? `&after=${after}` : ''}`,
          { headers: hsHeaders }
        )
        if (!res.ok) break
        const data = await res.json() as { results?: { recordId: unknown }[]; paging?: { next?: { after?: string } } }
        for (const m of data.results ?? []) directCompanyIds.push(String(m.recordId))
        after = data.paging?.next?.after ?? null
        if (!after) break
      }
    } else {
      // Contact list (objectTypeId '0-1' or null) — v1 contacts endpoint
      let vidOffset: number | null = null
      while (true) {
        const url = `${HS_BASE}/contacts/v1/lists/${listId}/contacts/all?count=100${vidOffset ? `&vid-offset=${vidOffset}` : ''}`
        const res = await fetch(url, { headers: hsHeaders })
        if (!res.ok) break
        const data = await res.json() as { contacts?: { vid: unknown }[]; 'has-more'?: boolean; 'vid-offset'?: number }
        for (const c of data.contacts ?? []) contactIds.push(String(c.vid))
        if (!data['has-more']) break
        vidOffset = data['vid-offset'] ?? null
        if (!vidOffset) break
      }
    }

    // Resolve contacts → companies via Associations API
    const resolvedCompanyIds: string[] = [...directCompanyIds]
    for (let i = 0; i < contactIds.length; i += 100) {
      const chunk = contactIds.slice(i, i + 100)
      const res = await fetch(`${HS_BASE}/crm/v4/associations/contacts/companies/batch/read`, {
        method: 'POST',
        headers: hsHeaders,
        body: JSON.stringify({ inputs: chunk.map((id) => ({ id })) }),
      })
      if (!res.ok) continue
      const data = await res.json()
      for (const r of data.results ?? []) {
        const companyId = r.to?.[0]?.toObjectId
        if (companyId) resolvedCompanyIds.push(String(companyId))
      }
    }
    return resolvedCompanyIds
  }

  // ── Collect company IDs ───────────────────────────────────────────────────

  const companyIdSet = new Set<string>()

  if (source === 'hubspot_list') {
    // Importing a HubSpot segment as a brand-new LeadPulse list
    const ids = await fetchSegmentCompanyIds(hubspotListId, hubspotListObjectTypeId)
    for (const id of ids) companyIdSet.add(id)
  }

  if (source === 'leadpulse_list') {
    // ── Source 1: companies previously synced from this LeadPulse list ─────
    // Query by the leadpulse_list_name custom property (existing behavior)
    let after: string | null = null
    while (true) {
      const res = await fetch(`${HS_BASE}/crm/v3/objects/companies/search`, {
        method: 'POST',
        headers: hsHeaders,
        body: JSON.stringify({
          filterGroups: [{ filters: [{ propertyName: 'leadpulse_list_name', operator: 'EQ', value: currentListName }] }],
          properties: ['hs_object_id'],
          limit: 100,
          ...(after ? { after } : {}),
        }),
      })
      if (!res.ok) break
      const data = await res.json() as { results?: { id: unknown }[]; paging?: { next?: { after?: string } } }
      for (const r of data.results ?? []) companyIdSet.add(String(r.id))
      after = data.paging?.next?.after ?? null
      if (!after) break
    }

    // ── Source 2: current segment members (if list originated from HubSpot) ─
    // Fetch the stored hubspot_list_id from the LeadPulse list record
    const { data: listRecord } = await db
      .from('prospect_lists')
      .select('hubspot_list_id, hubspot_list_object_type_id')
      .eq('id', currentListId)
      .single()

    if (listRecord?.hubspot_list_id) {
      const segmentIds = await fetchSegmentCompanyIds(
        listRecord.hubspot_list_id,
        listRecord.hubspot_list_object_type_id ?? null
      )
      for (const id of segmentIds) companyIdSet.add(id)
    }
  }

  const companyIds: string[] = [...companyIdSet]

  if (companyIds.length === 0) {
    return NextResponse.json({ imported: 0, updated: 0, newListId: null })
  }

  // ── Batch-fetch company details, associations, and contacts ────────────────

  const [companies, contactIdsByCompany] = await Promise.all([
    batchReadCompanies(companyIds, apiKey),
    batchGetCompanyContacts(companyIds, apiKey),
  ])

  const contactIds = [...contactIdsByCompany.values()].flat()
  const contactDetails = contactIds.length > 0 ? await batchReadContacts(contactIds, apiKey) : new Map<string, HsContactProps>()

  // ── Determine target list ──────────────────────────────────────────────────

  let targetListId = currentListId ?? ''

  if (source === 'hubspot_list') {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const safeTemplateId = UUID_RE.test(industryTemplateId ?? '') ? industryTemplateId : null

    const { data: newList, error } = await db
      .from('prospect_lists')
      .insert({
        user_id: userId,
        name: hubspotListName,
        industry_template_id: safeTemplateId,
        industry_name: industryName ?? null,
        service_keywords: serviceKeywords ?? [],
        selected_criteria: selectedCriteria ?? OFFERS[offerType as OfferType].defaultCriteria,
        offer_type: offerType,
        total_prospects: 0,
        hot_count: 0,
        warm_count: 0,
        cold_count: 0,
        status: 'pending',
        hubspot_list_id: hubspotListId ?? null,
        hubspot_list_object_type_id: hubspotListObjectTypeId ?? null,
      })
      .select('id')
      .single()

    if (error || !newList) {
      return NextResponse.json({ error: 'Failed to create list' }, { status: 500 })
    }
    targetListId = newList.id
  }

  // ── Load existing prospects for matching (leadpulse_list only) ────────────

  const byHubspotId = new Map<string, { id: string; scraped_at: string | null }>()
  const byEmail = new Map<string, { id: string; scraped_at: string | null }>()
  const byDomain = new Map<string, { id: string; scraped_at: string | null }>()

  if (source === 'leadpulse_list') {
    const { data: existing } = await db
      .from('prospects')
      .select('id, website_url, email, hubspot_company_id, scraped_at')
      .eq('list_id', targetListId)
      .eq('user_id', userId)

    for (const p of existing ?? []) {
      if (p.hubspot_company_id) byHubspotId.set(p.hubspot_company_id, { id: p.id, scraped_at: p.scraped_at })
      if (p.email) byEmail.set(p.email.toLowerCase(), { id: p.id, scraped_at: p.scraped_at })
      if (p.website_url) byDomain.set(extractDomain(p.website_url), { id: p.id, scraped_at: p.scraped_at })
    }
  }

  // ── Insert / update prospects ──────────────────────────────────────────────

  let imported = 0
  let updated = 0

  for (const company of companies) {
    if (!company.domain) continue // skip companies with no domain — can't scrape

    const companyContactIds = contactIdsByCompany.get(company.id) ?? []
    const contactId = companyContactIds[0] ?? null
    const contact = contactId ? (contactDetails.get(contactId) ?? null) : null
    const contactName = [contact?.firstName, contact?.lastName].filter(Boolean).join(' ') || null
    const teamTitles = [
      ...new Set(
        companyContactIds
          .map((cid) => contactDetails.get(cid)?.jobTitle)
          .filter((t): t is string => Boolean(t))
      ),
    ]
    const domain = extractDomain(company.domain)

    const hsContactFields = {
      contact_name: contactName,
      job_title: contact?.jobTitle ?? null,
      team_titles: teamTitles.length > 0 ? teamTitles : null,
      email: contact?.email ?? null,
      phone: contact?.phone ?? null,
      business_name: company.name,
      city: company.city,
      state: company.state,
      employee_count: company.employeeCount,
      revenue_range: company.annualRevenue,
      hubspot_company_id: company.id,
      hubspot_contact_id: contactId,
    }

    if (source === 'hubspot_list') {
      // New list — always insert
      await db.from('prospects').insert({
        list_id: targetListId,
        user_id: userId,
        website_url: toUrl(company.domain),
        score: 'cold',
        scrape_status: 'pending',
        ...hsContactFields,
      })
      imported++
    } else {
      // Match against existing prospects
      const match =
        byHubspotId.get(company.id) ??
        (contact?.email ? byEmail.get(contact.email.toLowerCase()) : undefined) ??
        byDomain.get(domain)

      if (match) {
        const isEnriched = match.scraped_at !== null
        const updateFields: Record<string, unknown> = { ...hsContactFields }
        if (!isEnriched) updateFields.website_url = toUrl(company.domain)
        await db.from('prospects').update(updateFields).eq('id', match.id)
        updated++
      } else {
        await db.from('prospects').insert({
          list_id: targetListId,
          user_id: userId,
          website_url: toUrl(company.domain),
          score: 'cold',
          scrape_status: 'pending',
          ...hsContactFields,
        })
        imported++
      }
    }
  }

  // Update list prospect count
  const { count } = await db
    .from('prospects')
    .select('*', { count: 'exact', head: true })
    .eq('list_id', targetListId)

  await db
    .from('prospect_lists')
    .update({ total_prospects: count ?? 0 })
    .eq('id', targetListId)

  return NextResponse.json({
    imported,
    updated,
    newListId: source === 'hubspot_list' ? targetListId : null,
  })
}
