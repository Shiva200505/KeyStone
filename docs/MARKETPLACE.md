# Marketplace listing draft: Keystone

For the Marketplace bonus track, a published listing **or** a submitted listing (review ticket) qualifies. Submit early:
review takes days, and the ticket number is enough for Devpost.

Steps (your account, not automatable):

1. Developer console → Keystone → **Distribution** → enable sharing. Fill in the privacy and security questions
   (answers below).
2. Create a Marketplace partner (vendor) profile at https://marketplace.atlassian.com/manage if you have none.
3. Publish `docs/PRIVACY.md` and `docs/TERMS.md` at public URLs (for example a public GitHub repository or GitHub
   Pages), and use those URLs below.
4. Marketplace → **Publish a new app** → Forge app → select Keystone → fill in the fields below → submit. Copy the
   review ticket link into `docs/SUBMISSION.md` (Bonus evidence → Marketplace).

## Listing fields

**App name:** Keystone

**Tagline (short summary):** See which areas of a Jira project only one person knows, and spread that knowledge
before someone goes on leave.

**Category:** Project management · Reports · Workflow

**Hosting:** Cloud (Forge). Runs on Atlassian: eligible.

**Pricing:** Free

### Highlights (title, then one sentence; add one screenshot each)

1. **Know where you are fragile.** One page shows every area of the project as at risk, thin or covered, worked
   out from the project's own Jira history, with no setup.
   Screenshot: the coverage map with the exposure headline.
2. **Plan for an absence.** Before you approve leave, see which areas would be left without cover, the open work
   that would wait, and who could step in.
   Screenshot: the *Plan for an absence* panel with a person selected.
3. **Fix it, and see it work.** One click creates a knowledge-sharing task for a second person. Keystone then shows
   the area's coverage before and after, so you can see whether the knowledge actually spread.
   Screenshot: an area with the before-and-after table and the *Improving* lozenge.

### Description

Over time, areas of work drift towards a single owner. Nobody plans it, and Jira does not show it, until that person
goes on holiday or resigns and the work stalls.

Keystone reads the history already in your Jira project: who was assigned each issue at any point, who commented and
who reported. It groups issues by the structure you already use (components, epics, labels or issue types) and
marks each area as **at risk** (one person), **thin** (two people, or one person holding most of the work) or
**covered**.

- Every number is traceable: click any score to see the issues behind it. Jira administrators can tune the weights.
- Each fragile area suggests a second person and explains why: linked work, shared labels, the same team (from
  Teamwork Graph) and current load.
- One click creates a Jira task to share the knowledge. Keystone's own tasks never count as coverage.
- On every issue, a *Knowledge cover* panel shows whether its area depends on one person, and gives the issue to a
  second person in one click.
- Ask the **Keystone Rovo agent** "Where are we thinnest?" or "What happens if Priya is away?". The same tools are
  available to any MCP client.

Keystone ranks areas, never people. It has no leaderboards and no individual performance scores.

**Privacy:** Keystone runs entirely on Atlassian (Forge). It makes no external calls, and no data leaves your
site. It reads Jira with the permissions of the person viewing it.

### Links

- Privacy policy: https://github.com/Shiva200505/KeyStone/blob/main/docs/PRIVACY.md
- Terms / EULA: https://github.com/Shiva200505/KeyStone/blob/main/docs/TERMS.md
- Documentation: https://github.com/Shiva200505/KeyStone#readme
- Support: https://github.com/Shiva200505/KeyStone/issues

### Images to prepare

- Logo: 144 × 144 PNG, made from `static/assets/keystone-icon.svg`. Export it from any SVG editor or browser; no
  PNG tool is installed on this machine.
- Banner: 1120 × 548 PNG (optional but recommended).
- Three or more screenshots, 1840 × 900 recommended. Take them from the production site in MP after seeding demo
  data, or from the sample dataset.

## Privacy and security answers (Distribution form)

| Question | Answer |
| --- | --- |
| Does the app store personal data outside Atlassian? | No. Forge KVS only (on Atlassian). |
| Does the app send data to external services (egress)? | No. No `external.fetch` permissions in the manifest. |
| What personal data is processed? | Atlassian account IDs and display names from Jira issues, used to compute coverage. |
| Where is data stored? | Forge KVS: a per-user cache of the analysed issues (reused for up to 24 hours, then re-read and overwritten), weights, task records, demo-data records. |
| Data retention / deletion | The cache is overwritten when the project is re-read. All app storage is deleted when the app is uninstalled. |
| Authentication | Forge `asUser` for everything a person views, so they see only what they can open in Jira. At-risk alert checks, switched on per project by a Jira administrator, read that project `asApp` and send email through Jira's notify API. |
