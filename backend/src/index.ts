import express from 'express';
import cors from 'cors';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { createHash } from 'crypto';
import { errorHandler, AppError } from './middleware/error.js';
import { corsOptionsDelegate } from './lib/cors.js';
import { getSeriesOrigins } from './lib/siteBrand.js';
import { prisma } from './config/database.js';
import { assertSecretsConfigured, warnWeakOptionalSecrets } from './config/secrets.js';

// Refuse to boot in production/preview with a missing, weak or placeholder JWT_SECRET.
assertSecretsConfigured();
warnWeakOptionalSecrets();

// Serialize BigInt as string in JSON. The only BigInt in the schema today is
// parties.host_telegram_chat_id, which is sensitive enough that we never want
// it leaking to clients via an implicit-select endpoint anyway — but several
// existing endpoints do `res.json({ ...party })` on Prisma results without an
// explicit select, and Express's default res.json throws on a raw BigInt.
// The frontend's dbPartyToParty mapper already calls String() on this field,
// so emitting it as a string here matches what the client expects.
(BigInt.prototype as any).toJSON = function () { return this.toString(); };
import authRoutes from './routes/auth.routes.js';
import partyRoutes from './routes/party.routes.js';
import rsvpRoutes from './routes/rsvp.routes.js';
import userRoutes from './routes/user.routes.js';
import eventRoutes from './routes/event.routes.js';
import nftRoutes from './routes/nft.routes.js';
import { nftClaimRouter, nftClaimCronRouter } from './routes/nftClaim.routes.js'; // claim-later-nft
import photoRoutes from './routes/photo.routes.js';
import { reelRouter, adminReelRouter } from './routes/reel.routes.js';
import photoFeedRoutes from './routes/photo-feed.routes.js';
import { mountPayoutReceiptUrlMiddleware } from './middleware/payoutReceiptUrls.js';
import heicRoutes from './routes/heic.routes.js'; // taleggio-71042: server-side HEIC->JPEG convert
import kitRoutes from './routes/kit.routes.js';
import gppRoutes from './routes/gpp.routes.js';
import gpp27Routes from './routes/gpp27.routes.js'; // soppressata-50927: admin-gated GPP27 (2027) create flow
import sideRoutes from './routes/side.routes.js'; // rigatoni-58919: admin-gated "side" (conference side-event) create flow
import donationRoutes from './routes/donation.routes.js';
import checkinRoutes from './routes/checkin.routes.js';
import displayRoutes from './routes/display.routes.js';
import raffleRoutes from './routes/raffle.routes.js';
import hackathonPublicRoutes from './routes/hackathon-public.routes.js';
import hackathonGalleryRoutes from './routes/hackathon-gallery.routes.js';
import hackathonParticipantRoutes, { hackathonCronRouter } from './routes/hackathon-participant.routes.js';
import { hackathonPollLimiter, isHackathonPollRead, isHackathonVoteWrite } from './lib/hackathon/pollLimit.js';
import hackathonRoutes from './routes/hackathon.routes.js';
import hackathonAwardsRoutes from './routes/hackathon-awards.routes.js';
import hackathonJudgeRoutes from './routes/hackathon-judge.routes.js';
import hackathonVotingRoutes from './routes/hackathon-voting.routes.js';
import staffRoutes from './routes/staff.routes.js';
import performerRoutes from './routes/performer.routes.js';
import venueRoutes from './routes/venue.routes.js';
import venuePhotoRoutes from './routes/venue-photo.routes.js';
import venueReportRoutes from './routes/venue-report.routes.js';
import sponsorRoutes from './routes/sponsor.routes.js';
import partnerIntakeRoutes from './routes/partner-intake.routes.js';
import budgetRoutes from './routes/budget.routes.js';
import { adminFastPassRouter, hostFastPassRouter } from './routes/host-fast-pass.routes.js';
import { requireAuth } from './middleware/auth.js';
import boothRoutes, { boothAdminRouter, boothJsonBody } from './routes/booth.routes.js'; // photo booth setup (public read, host write) + global flag admin
import nametagsRoutes, { nametagsAdminRouter } from './routes/nametags.routes.js'; // member name tags lookup (guests tab) + settings admin
import hostTrustRoutes from './routes/host-trust.routes.js'; // host trust report + settings (read-only; before /api/admin catch-all)
import payoutRoutes from './routes/payout.routes.js';
import eventAssistantRoutes from './routes/eventAssistant.routes.js';
import payoutDocumentVoteRoutes from './routes/payout-document-vote.routes.js';
import checklistRoutes from './routes/checklist.routes.js';
import reportRoutes from './routes/report.routes.js';
import leaderboardRoutes from './routes/leaderboard.routes.js';
import publicLeaderboardRoutes from './routes/publicLeaderboard.routes.js';
import seriesRoutes from './routes/series.routes.js';
import brandConfigRoutes from './routes/brandConfig.routes.js';
import siteGateRoutes from './routes/siteGate.routes.js';
import serviceTelegramRoutes from './routes/service-telegram.routes.js'; // PizzaDAO app send-only Telegram proxy (x-pizzadao-telegram-key gate)
import pizzadaoLinkRoutes from './routes/pizzadao-link.routes.js';
import serviceRoutes from './routes/service.routes.js'; // PizzaDAO member app service-to-service (x-service-key gate)
import adminSeriesRoutes from './routes/admin-series.routes.js';
import brandAdminRoutes, { brandAssetsCronRouter } from './routes/brand-admin.routes.js';
import { domainsCronRouter } from './routes/brand-admin.domain.routes.js';
import pageviewRoutes from './routes/pageview.routes.js';
import linkclickRoutes from './routes/linkclick.routes.js';
import funnelRoutes from './routes/funnel.routes.js';
import v1Routes from './routes/v1/index.js';
import { setupSwagger } from './swagger.js';
import aiPhoneRoutes from './routes/ai-phone.routes.js';
import stripePaymentsRoutes from './routes/stripe-payments.routes.js';
import orderingRoutes from './routes/ordering.routes.js';
import pizzaOrderRoutes from './routes/pizza-order.routes.js'; // basil-14648: AI ordering through pizza-mcp (OPOP), allowlisted parties only
import pizzaMcpWebhookRoutes from './routes/pizza-mcp-webhook.routes.js'; // basil-14648: signed order.updated webhook (raw body)
import jwksRoutes from './routes/jwks.routes.js'; // basil-14648: public JWKS for the tokens we mint for pizza-mcp
import telegramRoutes from './routes/telegram.routes.js';
import telegramLinkCallbackRoutes from './routes/telegram-link-callback.routes.js'; // provola-58505: moltobene host-link callback
import telegramInboundRoutes from './routes/telegram-inbound.routes.js'; // suppli-58533: moltobene host DM submissions
import hostTelegramRoutes from './routes/host-telegram.routes.js';
import underbossRoutes from './routes/underboss.routes.js';
import shippingRoutes from './routes/shipping.routes.js';
import adminRoutes from './routes/admin.routes.js';
import adminPayoutRoutes, { payoutWalletRouter, partyMarkPaidRouter } from './routes/admin-payout.routes.js';
import adminPartyRoutes from './routes/admin-party.routes.js';
import imageAuthenticityRoutes from './routes/imageAuthenticity.routes.js'; // marinara-61455: admin image-authenticity check
import graphicsAdminRoutes from './routes/graphics-admin.routes.js';
import logoAuditRoutes from './routes/logoAudit.routes.js';
import { sponsorUserAdminRouter, sponsorDashboardRouter, partnerAiShareRouter } from './routes/sponsor-user.routes.js';
import { invoiceHostRoutes, invoicePublicRoutes } from './routes/invoice.routes.js';
import { mouHostRoutes, mouPublicRoutes } from './routes/mou.routes.js';
import preferencesRoutes from './routes/preferences.routes.js';
import quizTemplateRoutes from './routes/quiz-template.routes.js';
import { quizHostRouter, quizPublicRouter } from './routes/quiz.routes.js';
import onesheetRoutes from './routes/onesheet.routes.js';
import scorecardRoutes from './routes/scorecard.routes.js';
import citiesRoutes from './routes/cities.routes.js';
import configRoutes from './routes/config.routes.js'; // marinara-71630 P5: admin/UB-gated private-config read endpoint
import resendWebhookRouter from './routes/webhooks.resend.routes.js';
import stripeWebhookRouter from './routes/webhooks.stripe.routes.js';
import ensRoutes from './routes/ens.routes.js';
import { surveyPublicRouter, surveyHostRouter, cronRouter } from './routes/survey.routes.js';
import { hostSurveyPublicRouter } from './routes/hostSurvey.routes.js'; // panzerotti-58527: public host survey (no auth)
import {
  surveyQuestionsAdminRouter,
  surveyQuestionSetsAdminRouter,
} from './routes/admin/surveyQuestions.routes.js';
import { surveyResponsesAdminRouter } from './routes/admin/surveyResponses.routes.js'; // gnocchi-58507: admin survey responses feed
import reminderRoutes from './routes/reminder.routes.js';
import { taxFormRouter, adminTaxFormRouter } from './routes/tax-form.routes.js';
import { publicTaxFormRequestRouter, adminTaxFormRequestRouter } from './routes/tax-form-request.routes.js';
import suggestionsRoutes from './routes/suggestions.routes.js'; // scarpetta-58472: admin/underboss-only suggestions list
import savedViewsRoutes from './routes/saved-views.routes.js'; // montanara-58497: per-account saved filter views (/payments + /underboss)
import bizdevRoutes from './routes/bizdev.routes.js'; // soppressata-72251: per-partner BizDev industry report (companies-only, no PII)
import pizzaSubmissionRoutes, { pizzaSubmissionCronRouter } from './routes/pizza-index-submissions.routes.js';
import pricePriorsRoutes from './routes/price-priors.routes.js'; // basil-14648 P2: signed price priors for pizza-mcp (aggregate only)
import pizzaIndexRoutes, { publicPizzaIndexRouter } from './routes/pizza-index.routes.js'; // sfincione-40417: Pizza Price Index (admin/UB review + public aggregates)
import adminMercuryRoutes from './routes/admin-mercury.routes.js'; // stromboli-58524: Mercury wire auto-reconciliation

const app = express();
const PORT = process.env.PORT || 3006;

// Trust proxy for Vercel serverless (trust first proxy)
app.set('trust proxy', 1);

// Allowed origins for CORS
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
  : [
      'https://rsv.pizza',
      'https://www.rsv.pizza',
      'https://globalpizza.party',
      'https://www.globalpizza.party',
      'http://localhost:5173',  // Vite dev server
      'http://localhost:5176',  // Vite dev server (alt port)
      'http://localhost:3000',
    ];

// Middleware
// tax-form-cors: public /api/tax-form-requests/* additionally allows the pizzadao-org origins (no credentials).
// wl-cors-series: active white-label series' site_url + site_aliases are trusted from the DB too.
app.use(cors(corsOptionsDelegate(ALLOWED_ORIGINS, getSeriesOrigins)));
// Resend webhook MUST be mounted BEFORE express.json() so its per-route
// express.raw() handler sees the unparsed body bytes that Svix signed.
// bounce-rate-heuristic.
app.use('/api/webhooks/resend', resendWebhookRouter);
// Stripe webhook also needs the raw body for signature verification.
app.use('/api/webhooks/stripe', stripeWebhookRouter);

// basil-14648: pizza-mcp webhook ALSO needs the raw bytes (HMAC over the exact body), so it
// mounts before express.json() too. JWKS is public and static.
app.use('/api/pizza-mcp', pizzaMcpWebhookRoutes);
app.use('/.well-known', jwksRoutes);
// sec-edge-functions: the Bland webhook HMAC covers the raw bytes, so keep them (before express.json()).
app.use('/api/ai-phone/webhook', express.raw({ type: () => true, limit: '1mb' }));

// Logo-cleanup upload accepts base64-encoded images up to ~5 MB raw
// (~6.7 MB base64). Must be registered BEFORE the global express.json()
// below, or the global 100 KB default fires first.
app.use('/api/admin/logo-bg-audit', express.json({ limit: '8mb' }));

// Photo booth setup can carry a logo data URL (~1.5 MB); 2 MB route-level limit, 413 when exceeded.
// Same rule: before the global express.json(). PUT only, and only after the token check, so an
// anonymous caller never gets a 2 MB body parsed.
app.put('/api/parties/:partyId/booth', requireAuth, ...boothJsonBody);

app.use(express.json());

// SECURITY: payout receipts live in the PRIVATE payout-receipts bucket. On the
// receipt routers only, sign bare receipt paths in JSON responses (per-caller
// party check) and un-sign round-tripped signed URLs in requests
// (see middleware/payoutReceiptUrls.ts).
mountPayoutReceiptUrlMiddleware(app);

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500, // limit each IP to 500 requests per windowMs
  message: { error: 'You\'ve been rate limited. Please wait a few minutes before trying again.' },
  standardHeaders: true,
  legacyHeaders: false,
  // Skip rate limit validation errors
  validate: false,
  // Host guest-list refetches (live updates) get their own per-user limiter below, so they can
  // neither starve nor be starved by check-in POSTs on shared venue Wi-Fi.
  // Authenticated hackathon polls (GET /hackathon/me, /hackathon/submissions) likewise get a
  // per-user limiter (lib/hackathon/pollLimit.ts), and authenticated vote writes are bounded
  // per user by the voting router (PR 7).
  skip: (req) => isHostGuestListRead(req) || isHackathonPollRead(req) || isHackathonVoteWrite(req),
});
app.use('/api', limiter);

// guests-anon-exposure: GET /api/parties/:id/guests is refetched on every realtime broadcast
// (debounced client-side). Separate, higher, still-bounded limit keyed per bearer token
// (hashed); unauthenticated callers fall back to a small per-IP bucket (they get 401 anyway).
function isHostGuestListRead(req: express.Request): boolean {
  return req.method === 'GET' && /^\/api\/parties\/[^/]+\/guests\/?$/.test(req.originalUrl.split('?')[0]);
}
const hostGuestListLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: (req) => (req.headers.authorization ? 900 : 60),
  message: { error: 'You\'ve been rate limited. Please wait a few minutes before trying again.' },
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  skip: (req) => !isHostGuestListRead(req),
  keyGenerator: (req) =>
    req.headers.authorization
      ? 'u:' + createHash('sha256').update(String(req.headers.authorization)).digest('hex').slice(0, 32)
      : 'ip:' + ipKeyGenerator(req.ip ?? ''),
});
app.use('/api', hostGuestListLimiter);
app.use('/api', hackathonPollLimiter);

// Stricter rate limit for RSVP submissions (prevent spam)
const rsvpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 50, // 50 RSVPs per hour per IP
  message: { error: 'Too many RSVP submissions, please try again later' },
});
app.use('/api/rsvp', rsvpLimiter);

// Routes
app.use('/api/admin/logo-bg-audit', logoAuditRoutes); // Graphics-admin logo cleanup (before /api/admin catch-all)
app.use('/api/admin/tax-form-requests', adminTaxFormRequestRouter); // calzone-70821: before /api/admin catch-all
app.use('/api/admin/tax-forms', adminTaxFormRouter); // salame-92110: admin tax-form review (before /api/admin catch-all)
app.use('/api/admin/pizza-index', pizzaIndexRoutes); // sfincione-40417: admin/UB-gated, before /api/admin catch-all
app.use('/api/admin/nametags', nametagsAdminRouter); // member name tag settings (super admin; before /api/admin catch-all)
app.use('/api/admin/booth', boothAdminRouter); // photo booth global flag (super admin; before /api/admin catch-all)
app.use('/api/admin/host-trust', hostTrustRoutes); // trusted hosts phase 1: read-only report + settings (before /api/admin catch-all)
app.use('/api/admin/host-fast-pass', adminFastPassRouter); // host fast pass review assist + budget pre-approval (before /api/admin catch-all)
app.use('/api/admin/payouts', adminPayoutRoutes); // Host payouts admin dashboard (before /api/admin catch-all)
app.use('/api/admin/payout-wallet', payoutWalletRouter); // coppa-91827: hot wallet address + balances (before /api/admin catch-all)
app.use('/api/admin/parties', partyMarkPaidRouter); // panettone-92103: party-level "mark party paid" bulk action — before /api/admin catch-all
app.use('/api/admin/parties', adminPartyRoutes); // fontina-91827: admin party-management routes (transfer ownership) — before /api/admin catch-all
app.use('/api/admin/image-authenticity', imageAuthenticityRoutes); // marinara-61455: image-authenticity check — before /api/admin catch-all
app.use('/api/admin/survey-questions', surveyQuestionsAdminRouter); // pugliese-58297: survey question CRUD — before /api/admin catch-all
app.use('/api/admin/survey-question-sets', surveyQuestionSetsAdminRouter); // pugliese-58297: survey question set version bump — before /api/admin catch-all
app.use('/api/admin/survey-responses', surveyResponsesAdminRouter); // gnocchi-58507: admin survey responses feed — before /api/admin catch-all
app.use('/api/admin/mercury', adminMercuryRoutes); // stromboli-58524: Mercury wire reconciliation — before /api/admin catch-all
app.use('/api/admin/reels', adminReelRouter); // sizzle reels: admin settings + music library (before /api/admin catch-all)
app.use('/api/admin/series', adminSeriesRoutes); // white-label: admin event-series CRUD + per-series checklist — before /api/admin catch-all
app.use('/api/admin', adminRoutes);          // Admin management routes
app.use('/api/graphics-admin', graphicsAdminRoutes); // Graphics admin management
app.use('/api/suggestions', suggestionsRoutes); // scarpetta-58472: admin/underboss-only site-wide suggestions (view-only)
app.use('/api/saved-views', savedViewsRoutes); // montanara-58497: per-account saved filter views (/payments + /underboss)
app.use('/api/telegram', telegramLinkCallbackRoutes); // provola-58505: moltobene host-link callback (x-api-key gate)
app.use('/api/telegram', telegramInboundRoutes); // suppli-58533: moltobene host DM submissions (x-api-key gate)
app.use('/api/underboss/telegram', telegramRoutes); // Telegram broadcast (before underboss catch-all)
app.use('/api/underboss', underbossRoutes); // Underboss dashboard (token auth + admin routes)
app.use('/api/sponsor-users', sponsorUserAdminRouter); // Sponsor user admin management
app.use('/api/sponsor-users', quizTemplateRoutes); // Quiz template CRUD (admin)
// scamorza-71819: public AI-share consolidated report endpoint. Must mount
// BEFORE `sponsorDashboardRouter` so the unauthenticated `/report/ai/:token`
// path matches first, before any of the auth-gated /api/sponsor routes.
app.use('/api/sponsor/report/ai', partnerAiShareRouter);
app.use('/api/sponsor', sponsorDashboardRouter); // Sponsor dashboard (login-based auth)
app.use('/api/shipping', shippingRoutes); // Shipping coordinator dashboard
app.use('/api/tax-form-requests', publicTaxFormRequestRouter); // calzone-70821: public token-authed tax-form requests
app.use('/api/tax-forms', taxFormRouter); // salame-92110: host tax-form upload (W-9 / W-8BEN / W-8BEN-E)
app.use('/api/auth', authRoutes);
app.use('/api/heic', heicRoutes); // taleggio-71042: public server-side HEIC->JPEG convert (no auth; SSRF-guarded)
app.use('/api/photos', photoFeedRoutes); // margherita-43821: public global photos feed
app.use('/api/payouts', payoutDocumentVoteRoutes); // napoletana-58210: vote on payout-sourced pizza photos
app.use('/api/parties', photoRoutes); // Photo routes first (some are public)
app.use('/api/parties', pizzaOrderRoutes); // basil-14648: AI ordering (host/co-host + pilot allowlist on every route)
app.use('/api/parties', reelRouter); // Sizzle reels (host/co-host/admin; auth per route)
app.use('/api/parties', hostTelegramRoutes); // Host Telegram connect/disconnect routes (host only)
app.use('/api/parties', kitRoutes);   // Kit routes for party kit requests
app.use('/api/parties', donationRoutes); // Donation routes (some are public)
app.use('/api/parties', staffRoutes); // Staff routes (host only)
app.use('/api/parties', raffleRoutes); // Raffle routes before partyRoutes (has own auth per-route)
app.use('/api/parties', nametagsRoutes); // Member name tags: guests-tab permission (auth per route, before partyRoutes)
app.use('/api/parties', boothRoutes); // Photo booth: public read, host/co-host write (auth per route, before partyRoutes)
app.use('/api/parties', hackathonPublicRoutes); // Hackathon public read (host gets the full setup)
app.use('/api/parties', hackathonGalleryRoutes); // Hackathon public gallery + project pages (PR 6; host gets a preview)
app.use('/api/parties', hackathonVotingRoutes); // Hackathon public voting (PR 7; voter + host routes, checks per route)
app.use('/api/parties', hackathonParticipantRoutes); // Hackathon teams + submissions (auth + eligibility / team checks per route)
app.use('/api/parties', hackathonRoutes); // Hackathon host setup (auth + host check per route)
app.use('/api/parties', hackathonAwardsRoutes); // Hackathon winners, reveal, payout tracking (host only, PR 5)
app.use('/api/hackathon-judge', hackathonJudgeRoutes); // Hackathon judging (auth + active judge of this hackathon per route)
app.use('/api/parties', displayRoutes); // Display routes (host management, some public)
app.use('/api/parties', performerRoutes); // Performer/music routes
app.use('/api/parties', venuePhotoRoutes); // Venue photo routes (host only)
app.use('/api/parties', venueReportRoutes); // Venue report routes (includes public)
app.use('/api/parties', venueRoutes); // Venue routes (host only)
app.use('/api/partner-intake', partnerIntakeRoutes); // Public partner intake form routes
app.use('/api/invoice', invoicePublicRoutes); // Public invoice view routes (token-gated)
app.use('/api/parties', invoiceHostRoutes); // Invoice host routes (before sponsorRoutes)
app.use('/api/mou', mouPublicRoutes); // Public MOU view + sign routes (token-gated)
app.use('/api/parties', mouHostRoutes); // MOU host routes (before sponsorRoutes)
app.use('/api/parties', sponsorRoutes); // Sponsor CRM routes (host only)
app.use('/api/parties', budgetRoutes); // Budget routes (host only)
app.use('/api/parties', hostFastPassRouter); // Host fast pass badge + approved budget (host only)
app.use('/api/parties', payoutRoutes); // Payout/reimbursement routes (host only, before partyRoutes)
app.use('/api/parties', eventAssistantRoutes); // arancini-58492: NL event assistant (path-scoped auth, before partyRoutes)
app.use('/api/parties', checklistRoutes); // Checklist routes (host only)
app.use('/api/parties', reportRoutes); // Report routes (includes public report viewing)
app.use('/api/parties', leaderboardRoutes); // quattro-71244: gamified dashboard leaderboard (host only, before partyRoutes)
app.use('/api/parties', quizHostRouter); // Quiz CRUD routes (host only, before partyRoutes)
app.use('/api/parties', surveyHostRouter); // romana-61204: survey send/results (host only, path-scoped, before partyRoutes)
app.use('/api/parties', partyRoutes); // Party routes have global auth (must be last /api/parties router)
app.use('/api/rsvp', rsvpRoutes);
app.use('/api/preferences', preferencesRoutes); // Caller's own preferences (auth required)
app.use('/api/user', userRoutes);
app.use('/api/events', pageviewRoutes); // Page view tracking (public, before eventRoutes)
app.use('/api/events', linkclickRoutes); // Link click tracking (public, before eventRoutes)
app.use('/api/events', funnelRoutes); // RSVP funnel tracking (public)
app.use('/api/events', quizPublicRouter); // Public quiz endpoints (before eventRoutes)
app.use('/api/events', onesheetRoutes); // One Sheet interest form (public, before eventRoutes)
app.use('/api/events', eventRoutes);
app.use('/api/nft/claim', nftClaimRouter); // claim-later-nft: token/guest claim endpoints, before /api/nft
app.use('/api/nft', nftRoutes);
app.use('/api/gpp', gppRoutes);
app.use('/api/gpp27', gpp27Routes); // soppressata-50927: GPP27 (2027) admin/UB-gated create flow, budget, agreement, publish gates
app.use('/api/side', sideRoutes); // rigatoni-58919: side-event admin/UB-gated create flow, cap, agreement, publish gates
app.use('/api/cities', citiesRoutes); // Public list of cities hosting GPP events
app.use('/api/config', configRoutes); // marinara-71630 P5: admin/UB-gated city-tier + sponsorship-pricing + GPP27 reimbursement config
app.use('/api/pizza-index/submissions', pizzaSubmissionRoutes); // sfincione-40417: public receipt submissions (anonymous allowed); before the aggregates router
app.use('/api/pizza-index', pricePriorsRoutes); // basil-14648 P2: /priors and /priors.jws, before the aggregates router
app.use('/api/pizza-index', publicPizzaIndexRouter); // sfincione-40417: public aggregates only (n>=3 parties, GPP 2026), cached 1h
app.use('/api/leaderboard', publicLeaderboardRoutes); // stromboli-71593: public /leaderboard ranking GPP parties + countries
app.use('/api/brand-config', brandConfigRoutes); // white-label: public runtime brand config (host or slug), CDN-cacheable
app.use('/api/site-gate', siteGateRoutes); // wl-multi-domain: per-host site gate state + verify (bearer SITE_GATE_KEY, server-to-server)
app.use('/api/series', seriesRoutes); // white-label: public read-only event-series branding config
app.use('/api/cron', brandAssetsCronRouter); // brand-uploads tmp cleanup (CRON_SECRET)
app.use('/api/cron', domainsCronRouter); // partner domain + sending-domain rechecks (CRON_SECRET)
app.use('/api/brand-admin', brandAdminRoutes); // white-label: brand admins (invite accept; series-scoped settings in the next PR)
app.use('/api/service/telegram', serviceTelegramRoutes); // must stay before /api/service
app.use('/api/pizzadao-link', pizzadaoLinkRoutes); // account-link token for pizzadao.org (signed-in user)
app.use('/api/service', serviceRoutes); // GPP host lookup for pizzadao.org missions (PIZZADAO_SERVICE_KEY gate)
app.use('/api/ens', ensRoutes); // taleggio-30219: ENS → 0x resolution utility (auth-optional)
app.use('/api', reminderRoutes); // margherita-58471: T-4h reminder cron + one-click unsubscribe
app.use('/api/checkin', checkinRoutes);
app.use('/api/survey', surveyPublicRouter); // romana-61204: public token-based survey (no auth)
app.use('/api/host-survey', hostSurveyPublicRouter); // panzerotti-58527: public token-based host survey (no auth)
app.use('/api/cron', pizzaSubmissionCronRouter); // sfincione-40417: orphaned submission upload cleanup (CRON_SECRET)
app.use('/api/cron', hackathonCronRouter); // hackathon PR 3: abandoned tmp upload cleanup in hackathon-media (CRON_SECRET)
app.use('/api/cron', nftClaimCronRouter); // claim-later-nft: hourly post-event NFT mint/issue/email (CRON_SECRET)
app.use('/api/cron', cronRouter); // romana-61204: cron-only survey auto-send (CRON_SECRET gate)
app.use('/api/scorecard', scorecardRoutes);
app.use('/api/bizdev', bizdevRoutes); // soppressata-72251: per-partner BizDev industry report (auth-gated per-route)
app.use('/api/display', displayRoutes); // Public display viewer routes
app.use('/api/reports', reportRoutes); // Public report viewing via slug
app.use('/api/reports', venueReportRoutes); // Public venue report viewing via slug

// Public API v1 routes
app.use('/api/v1', v1Routes);

// Swagger documentation
setupSwagger(app);
app.use('/api/ai-phone', aiPhoneRoutes);
app.use('/api/ordering', orderingRoutes); // sec-edge-functions-2: search-pizzerias + square-order
app.use('/api/stripe-payments', stripePaymentsRoutes); // sec-edge-functions: donation/invoice/setup intents

// Health check — calabrese-58204: now includes a DB round-trip so external
// uptime monitors can detect connection-pool exhaustion / DB-saturation
// incidents like the 2026-05-19 outage instead of seeing a healthy app
// process sitting on a dead pool.
app.get('/api/health', async (_req, res) => {
  const start = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    const dbMs = Date.now() - start;
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      version: '1.1.0',
      dbMs,
      degraded: dbMs > 1000,
    });
  } catch (e: any) {
    res.status(503).json({
      status: 'degraded',
      timestamp: new Date().toISOString(),
      error: e?.code || 'DB_UNREACHABLE',
      dbMs: Date.now() - start,
    });
  }
});

// API documentation page
app.get('/api', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RSV.Pizza API</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, monospace; background: #0a0a0a; color: #e0e0e0; padding: 2rem; max-width: 900px; margin: 0 auto; line-height: 1.6; }
  h1 { color: #ff393a; font-size: 2rem; margin-bottom: 0.5rem; }
  h2 { color: #ff393a; font-size: 1.3rem; margin: 2rem 0 1rem; border-bottom: 1px solid #222; padding-bottom: 0.5rem; }
  h3 { color: #ccc; font-size: 1rem; margin: 1.5rem 0 0.5rem; }
  p, li { color: #aaa; }
  a { color: #ff393a; text-decoration: none; }
  a:hover { text-decoration: underline; }
  code { background: #1a1a1a; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; color: #f0f0f0; }
  pre { background: #111; border: 1px solid #222; border-radius: 8px; padding: 1rem; overflow-x: auto; margin: 0.5rem 0 1rem; font-size: 0.85em; line-height: 1.5; }
  pre code { background: none; padding: 0; }
  .endpoint { background: #111; border: 1px solid #222; border-radius: 8px; padding: 1rem 1.2rem; margin: 0.75rem 0; }
  .method { display: inline-block; background: #1a3a1a; color: #4ade80; padding: 2px 8px; border-radius: 4px; font-weight: 700; font-size: 0.8em; margin-right: 0.5rem; }
  .path { color: #f0f0f0; font-family: monospace; font-size: 0.95em; }
  .param { color: #facc15; }
  .desc { color: #888; font-size: 0.9em; margin-top: 0.3rem; }
  .badge { display: inline-block; background: #1a1a2e; color: #818cf8; padding: 2px 8px; border-radius: 4px; font-size: 0.75em; margin-left: 0.5rem; }
  .note { background: #1a1a0a; border: 1px solid #333; border-radius: 8px; padding: 0.75rem 1rem; margin: 1rem 0; font-size: 0.9em; color: #cca; }
  ul { padding-left: 1.5rem; margin: 0.5rem 0; }
  li { margin: 0.25rem 0; }
  .subtitle { color: #666; font-size: 1rem; margin-bottom: 2rem; }
</style>
</head>
<body>

<h1>RSV.Pizza API</h1>
<p class="subtitle">Public API for accessing Global Pizza Party events</p>

<div class="note">
  Base URL: <code>https://api.rsv.pizza</code><br>
  All responses are JSON. No authentication required for public endpoints.<br>
  Responses are cached for 5 minutes.
</div>

<h2>Events</h2>

<div class="endpoint">
  <span class="method">GET</span>
  <span class="path">/api/gpp/events</span>
  <span class="badge">public</span>
  <p class="desc">List all Global Pizza Party events. Supports filtering.</p>
</div>

<h3>Query Parameters</h3>
<ul>
  <li><code><span class="param">city</span></code> — Filter by city name (case-insensitive, partial match). Example: <code>?city=london</code></li>
  <li><code><span class="param">country</span></code> — Filter by country (case-insensitive, partial match). Example: <code>?country=nigeria</code></li>
  <li><code><span class="param">region</span></code> — Filter by region slug. Example: <code>?region=western-europe</code></li>
  <li><code><span class="param">limit</span></code> — Max results (default: 500, max: 500)</li>
  <li><code><span class="param">offset</span></code> — Pagination offset (default: 0)</li>
</ul>

<h3>Regions</h3>
<p><code>usa</code>, <code>canada</code>, <code>central-america</code>, <code>south-america</code>, <code>western-europe</code>, <code>eastern-europe</code>, <code>india</code>, <code>china</code>, <code>asia</code>, <code>middle-east</code>, <code>west-africa</code>, <code>east-africa</code>, <code>south-africa</code>, <code>oceania</code></p>

<h3>Example Request</h3>
<pre><code>curl https://api.rsv.pizza/api/gpp/events?country=brazil</code></pre>

<h3>Response</h3>
<pre><code>{
  "events": [
    {
      "id": "abc123",
      "name": "Global Pizza Party S\u00e3o Paulo",
      "city": "S\u00e3o Paulo",
      "customUrl": "saopaulo",
      "inviteCode": "abc123",
      "url": "https://rsv.pizza/saopaulo",
      "date": "2026-05-22T21:00:00.000Z",
      "endTime": "2026-05-23T00:00:00.000Z",
      "timezone": "America/Sao_Paulo",
      "country": "Brazil",
      "region": "south-america",
      "address": "R. Example 123, S\u00e3o Paulo",
      "venueName": "Pizza Place",
      "latitude": -23.5505,
      "longitude": -46.6333,
      "eventImageUrl": "https://...",
      "guestCount": 42,
      "rsvpOpen": true
    }
  ],
  "total": 4,
  "limit": 500,
  "offset": 0
}</code></pre>

<h2>Single Event by City</h2>

<div class="endpoint">
  <span class="method">GET</span>
  <span class="path">/api/gpp/events/by-city/<span class="param">:citySlug</span></span>
  <span class="badge">public</span>
  <p class="desc">Look up a single GPP event by its city URL slug (lowercase, no spaces).</p>
</div>

<h3>Example</h3>
<pre><code>curl https://api.rsv.pizza/api/gpp/events/by-city/london</code></pre>

<h3>Response</h3>
<pre><code>{
  "event": {
    "name": "Global Pizza Party London",
    "city": "London",
    "customUrl": "london",
    "url": "https://rsv.pizza/london",
    "date": "2026-05-22T17:00:00.000Z",
    "endTime": "2026-05-22T20:00:00.000Z",
    "timezone": "Europe/London",
    "country": "United Kingdom",
    "region": "western-europe",
    "guestCount": 87,
    "rsvpOpen": true
  }
}</code></pre>

<h2>Single Event by Slug</h2>

<div class="endpoint">
  <span class="method">GET</span>
  <span class="path">/api/events/<span class="param">:slug</span></span>
  <span class="badge">public</span>
  <p class="desc">Get full public details for any event (not just GPP) by invite code or custom URL.</p>
</div>

<h3>Example</h3>
<pre><code>curl https://api.rsv.pizza/api/events/london</code></pre>

<h2>Partners</h2>

<div class="endpoint">
  <span class="method">GET</span>
  <span class="path">/api/gpp/partners</span>
  <span class="badge">public</span>
  <p class="desc">Aggregated partner logos across all approved Global Pizza Party events. Deduplicated by normalized logo URL with a fallback on normalized name. Cached for 10 minutes.</p>
</div>

<h3>Example Request</h3>
<pre><code>curl https://api.rsv.pizza/api/gpp/partners</code></pre>

<h3>Response</h3>
<pre><code>{
  "partners": [
    {
      "name": "PizzaDAO",
      "logoUrl": "https://...",
      "website": "https://pizzadao.org",
      "brandDescription": "PizzaDAO is a community of pizza enthusiasts...",
      "brandTwitter": "PizzaDAO",
      "brandInstagram": "rare.pizzas",
      "category": "community",
      "eventCount": 423,
      "events": [
        { "slug": "london", "city": "London", "sponsorId": "clz0a1b2c3d4e5f6g7h8i9j0" },
        { "slug": "saopaulo", "city": "São Paulo", "sponsorId": "clz0k1l2m3n4o5p6q7r8s9t0" }
      ]
    }
  ],
  "total": 47,
  "generatedAt": "2026-05-15T12:34:56.789Z"
}</code></pre>

<h2>Health Check</h2>

<div class="endpoint">
  <span class="method">GET</span>
  <span class="path">/api/health</span>
  <span class="badge">public</span>
  <p class="desc">Returns API status and version.</p>
</div>

<div class="note" style="margin-top: 2rem;">
  <strong>Rate limits:</strong> 500 requests per 15 minutes per IP.<br>
  <strong>Questions?</strong> Reach out on <a href="https://t.me/pizzadao">Telegram</a> or email <a href="mailto:hello@rarepizzas.com">hello@rarepizzas.com</a>.
</div>

<p style="margin-top: 2rem; color: #444; font-size: 0.8em;">Powered by <a href="https://rsv.pizza" style="color: #555;">RSV.Pizza</a></p>

</body>
</html>`);
});

// Error handler (must be last)
app.use(errorHandler);

// Start server (only in non-Vercel environments)
if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

// Export for Vercel
export default app;
