import { scrapeUrl, scrapeHtml, sleep } from '@/lib/scraper'
import { playwrightFetch } from '@/lib/scraper/playwrightFetch'
import { createServiceClient } from '@/lib/supabase/server'
import { qualifyProspect, shouldQualify } from '@/lib/scraper/qualify'
import { scoreProspect } from '@/lib/scraper/score'
import type { ErrorSummary, ErrorType, OfferType, Qualification, Score } from '@/types'

export async function processJob(
  listId: string,
  jobId: string,
  userId: string,
  keywords: string[],
  criteria: string[],
  db: ReturnType<typeof createServiceClient>,
  isPro = false
) {
  const SCRAPE_DELAY = isPro ? 150 : 500
  // Fetch offer type from the list — drives scoring logic
  const { data: listRecord } = await db
    .from('prospect_lists')
    .select('offer_type')
    .eq('id', listId)
    .single()
  const offerType: OfferType = (listRecord?.offer_type as OfferType) ?? 'lead_capture'

  const { data: pendingProspects } = await db
    .from('prospects')
    .select('id, website_url, business_name, employee_count, revenue_range, job_title, team_titles')
    .eq('list_id', listId)
    .eq('scrape_status', 'pending')

  if (!pendingProspects) return

  const { count: skippedCount } = await db
    .from('prospects')
    .select('*', { count: 'exact', head: true })
    .eq('list_id', listId)
    .eq('scrape_status', 'skipped')

  let processed = 0
  let failed = 0
  let hot = 0
  let warm = 0
  let cold = 0
  let totalMs = 0
  let playwrightFallbackCount = 0
  let qualifyAttempted = 0
  let qualified = 0
  let preFiltered = 0
  const errorTypeCounts: Partial<Record<ErrorType, number>> = {}

  for (const prospect of pendingProspects) {
    await db.from('prospects').update({ scrape_status: 'processing' }).eq('id', prospect.id)

    const t0 = Date.now()
    const firmographics = {
      employeeCount: prospect.employee_count ?? null,
      revenueRange: prospect.revenue_range ?? null,
    }
    let result = await scrapeUrl(prospect.website_url, keywords, criteria, offerType, firmographics)
    let usedPlaywright = false

    // Playwright fallback for SPA/React sites that return an empty page shell
    if (!result.success && result.errorType === 'EMPTY_PAGE') {
      const html = await playwrightFetch(prospect.website_url)
      if (html) {
        result = scrapeHtml(html, keywords, criteria, offerType, firmographics)
        usedPlaywright = true
        playwrightFallbackCount++
      }
    }

    totalMs += Date.now() - t0

    if (result.success && result.data) {
      // Qualification pass — facts about what they sell and who sells it.
      // Gated by a cheap pre-filter so obvious misses never cost a model call.
      let qualification: Qualification | null = null
      if (offerType === 'sales_coaching') {
        const passesPreFilter = shouldQualify({
          hasOnlineBooking: result.data.has_online_booking ?? null,
          hasContactForm: result.data.has_contact_form ?? null,
          services: result.data.high_ticket_services ?? [],
          crmPlatform: result.data.crm_platform ?? null,
          employeeCount: prospect.employee_count ?? null,
          teamTitles: prospect.team_titles ?? null,
        })
        if (passesPreFilter) {
          qualifyAttempted++
          qualification = await qualifyProspect({
            websiteUrl: prospect.website_url,
            homeHtml: result.html,
            businessName: prospect.business_name ?? result.data.business_name ?? null,
            employeeCount: prospect.employee_count ?? null,
            revenueRange: prospect.revenue_range ?? null,
            teamTitles: prospect.team_titles ?? null,
          })
          if (qualification) qualified++
        } else {
          preFiltered++
        }
      }

      // Re-score on the extracted facts — the keyword score was only the gate
      const rescored = qualification
        ? scoreProspect({
            hasChat: result.data.has_chatbot ?? 'unknown',
            chatPlatform: result.data.chatbot_platform ?? null,
            hasOnlineBooking: result.data.has_online_booking ?? 'unknown',
            hasContactForm: result.data.has_contact_form ?? 'unknown',
            highTicketServices: result.data.high_ticket_services ?? [],
            crmPlatform: result.data.crm_platform ?? null,
            crmEmrPlatform: result.data.crm_emr_platform ?? null,
            employeeCount: prospect.employee_count ?? null,
            revenueRange: prospect.revenue_range ?? null,
            qualification,
            criteria,
            offerType,
          })
        : null

      const dataToWrite = {
        ...result.data,
        ...(usedPlaywright && { scrape_source: 'playwright' }),
        ...(qualification && {
          qualification,
          qualification_generated_at: new Date().toISOString(),
        }),
        ...(rescored && {
          score: rescored.score,
          score_reason: rescored.score_reason,
          outreach_hook: rescored.outreach_hook,
        }),
      }
      const finalScore: Score = rescored?.score ?? result.data.score ?? 'cold'
      const { error: updateErr } = await db
        .from('prospects')
        .update(dataToWrite)
        .eq('id', prospect.id)
      if (updateErr) {
        console.error(`[scrape] DB update failed for ${prospect.website_url}:`, updateErr.message)
        await db
          .from('prospects')
          .update({ scrape_status: 'error', scrape_error: `DB write failed: ${updateErr.message}`, score: 'cold' })
          .eq('id', prospect.id)
        failed++
      } else {
        if (finalScore === 'hot') hot++
        else if (finalScore === 'warm') warm++
        else cold++
      }
    } else {
      const et: ErrorType = result.errorType ?? 'UNKNOWN'
      errorTypeCounts[et] = (errorTypeCounts[et] ?? 0) + 1
      await db
        .from('prospects')
        .update({
          scrape_status: 'error',
          scrape_error: result.error ?? 'Unknown',
          error_type: et,
          score: 'cold',
        })
        .eq('id', prospect.id)
      failed++
    }

    processed++
    await db
      .from('scrape_jobs')
      .update({ processed_urls: processed, failed_urls: failed })
      .eq('id', jobId)

    await sleep(SCRAPE_DELAY)
  }

  const errorSummary: ErrorSummary & {
    playwright_fallback_count?: number
    qualification?: { attempted: number; succeeded: number; pre_filtered: number }
  } = {
    succeeded: processed - failed,
    failed,
    skipped: skippedCount ?? 0,
    by_error_type: errorTypeCounts,
    avg_scrape_ms: processed > 0 ? Math.round(totalMs / processed) : null,
    ...(playwrightFallbackCount > 0 && { playwright_fallback_count: playwrightFallbackCount }),
    ...(qualifyAttempted + preFiltered > 0 && {
      qualification: { attempted: qualifyAttempted, succeeded: qualified, pre_filtered: preFiltered },
    }),
  }

  await db
    .from('scrape_jobs')
    .update({ status: 'complete', completed_at: new Date().toISOString(), error_summary: errorSummary })
    .eq('id', jobId)

  await db
    .from('prospect_lists')
    .update({ status: 'complete', hot_count: hot, warm_count: warm, cold_count: cold })
    .eq('id', listId)

  const month = new Date().toISOString().slice(0, 7)
  await db.rpc('increment_usage', { p_user_id: userId, p_month: month, p_count: processed - failed })
}
