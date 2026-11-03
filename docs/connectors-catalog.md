# Ultron — Connectors Catalog (original, target 94+)

Built from our own category plan using each service's public API/SDK (or MCP server where one exists), not from any competitor's list or implementation. Each connector declares: auth type, scopes, tools (read / draft / write), data class default, rate limits, and approval-gate defaults (writes gated).

Delivery waves (macOS first; cloud connectors are OS-independent):

## Wave 1 — launch core (~15)
Gmail · Google Calendar · Google Drive · Google Docs · Google Sheets · Outlook Mail · Outlook Calendar · Slack · GitHub · Notion · Linear · Lexvey (plugin) · Apple Calendar/Reminders (local) · Finder/Files (local) · Terminal (local)

## Wave 2 — collaboration & docs (~25)
Inbox/chat: Discord · Microsoft Teams · Telegram · WhatsApp · iMessage (local) · Google Contacts · Zoom · Google Meet · Zendesk · Intercom
Scheduling: Calendly · Cal.com
Docs/files: Google Slides · OneDrive · SharePoint · Dropbox · Box · Confluence · Evernote · Apple Notes (local) · Obsidian (local vault) · Word/Excel/PowerPoint (local)

## Wave 3 — work management & dev (~20)
Tasks: Jira · Asana · ClickUp · Todoist · Trello · Monday · Airtable · Things (local)
Design: Figma · Canva · Miro
Dev/infra: GitLab · Bitbucket · Sentry · Vercel · Supabase · Cloudflare · Docker (local) · Railway · AWS (read-only first)

## Wave 4 — data, sales, finance, research (~20)
Analytics/data: Google Analytics · PostHog · Mixpanel · BigQuery
Sales/CRM: HubSpot · Salesforce · Pipedrive · Apollo
Finance: Stripe · PayPal · QuickBooks · Xero
Research/media: Web search · YouTube · arXiv · Wikipedia · Spotify · Apple Music (local)
Legal: DocuSign · Clio

## Wave 5 — local macOS app automation (~15)
One generic **App Automation** connector (Apple Events + Shortcuts + Accessibility) with per-app profiles instead of one hand-built connector per app: Safari · Chrome · Mail · Messages · Contacts · Notes · Reminders · Photos · Preview · Pages/Numbers/Keynote · System Settings · Music · Calculator · Weather · Voice Memos · Screen/Window tools

## Rules for every connector
- OAuth with minimal scopes; tokens in the OS keychain; revocation UI.
- Read and draft by default; write/send/delete behind approval gates.
- Data-class aware: a connector can be tagged Confidential and then excluded from memory/context.
- Contract tests with recorded fixtures; no live-credential tests in CI.
- Respect each provider's API terms (rate limits, no scraping where API exists, no storage beyond what the terms allow).
- Count to 94+ is met by waves 1–5; ordering can change by user demand.
