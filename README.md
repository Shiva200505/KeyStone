# Keystone

**Find the areas of your work that only one person knows, before they go on leave.**

![Atlassian Forge](https://img.shields.io/badge/Atlassian-Forge-0052CC?logo=atlassian&logoColor=white)
![Jira](https://img.shields.io/badge/Jira-Cloud-0052CC?logo=jira&logoColor=white)
![Rovo agent + MCP](https://img.shields.io/badge/Rovo-agent%20%2B%20MCP-6554C0)
![Tests](https://img.shields.io/badge/tests-62%20passing-36B37E)
![Egress](https://img.shields.io/badge/egress-none-36B37E)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

Keystone is an Atlassian Forge app for Jira. It reads who has actually worked on each area of a project (components,
epics, labels or issue types), counts how many people know each one, and shows a coverage map:

| Status | Meaning |
| --- | --- |
| **AT RISK** | One person holds the area. If they are away, nobody else has worked on it. |
| **THIN** | Two people, or three or more where one person holds 70% or more of the work. |
| **COVERED** | Knowledge is spread across the team. |

One click creates a Jira task to spread that knowledge, assigned to the current owner and naming a suggested second
person. The area then shows a before-and-after of its coverage, so you can see whether the knowledge actually spread.

> Keystone measures how well **areas** are covered. It never ranks people or their output.

Built for **Atlassian Codegeist 2026**, category *Apps for Business Teams*.

---

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Project layout](#project-layout)
- [Getting started](#getting-started)
- [Trying it out](#trying-it-out)
- [Tests](#tests)
- [Privacy and security](#privacy-and-security)
- [Limits](#limits)
- [License](#license)

## Features

- **Coverage map** (Jira global page). Every area of a project with its status, contributor count and top share, plus
  an exposure headline: the share of open issues sitting in at-risk or thin areas. Every number clicks through to the
  issues behind it.
- **Suggested second person.** For each thin or at-risk area, the best person to learn it next, with the reason shown
  (shared issues, linked issues, same epic or label, lighter load, same team).
- **Knowledge-sharing tasks.** One button creates a Jira task with a structured description. Keystone keeps a snapshot
  of the area and marks it **Improving** once the second person builds a real share of it.
- **Plan for an absence.** Pick who is going to be away (people are listed alphabetically, never ranked) and see the
  areas that depend on them, the open work that would wait, and who could cover each one.
- **Pairing plan.** For each fragile area, two pairing sessions on a real open issue: first the owner drives, then a
  week later the second person drives with the owner reviewing. Sessions fall on working days and nobody is booked
  twice on one day. One click schedules it as a Jira task, due on the first session, with the owner watching.
- **Documentation nudges.** When an issue in an at-risk area is assigned to the only person who knows it, the issue
  panel asks for a 15-minute handover note or a short screen recording, and creates a templated task in one click.
  It asks once per area, then shows the note's status. Areas can also request one from the page.
- **Onboarding risk matrix.** Areas by how widely they are known and how much open work they have. Pick who is
  joining and Keystone recommends up to three areas where they would spread knowledge fastest, each with a first
  issue (never taken from anyone but the area's owner) and the owner as mentor.
- **Knowledge cover panel** on every issue. It shows the issue's area and who it depends on, and offers a one-click
  *Assign to* the suggested second person.
- **At-risk alerts.** A Jira administrator switches alerts on per project. Issue changes schedule a coverage check about
  20 seconds later, and when an area comes to depend on one person, Jira emails the administrators who opted in and the
  page shows a "newly at risk" banner.
- **Rovo agent and MCP server.** Five actions answer "Where are we thinnest?", "What if X is away?", "Who should cover
  Y?", "Who should take PAY-123?" and create the knowledge-sharing task, after the user confirms in Rovo. The same five
  actions are exposed as MCP tools.
- **Teamwork Graph.** Team membership breaks ties in the suggestion rule, with a silent fallback to Jira REST.
- **Demo data.** Seed a realistic set of labelled issues into a project you administer, and remove them again in one
  click. A fictional sample project, *Northwind Payments*, works with no Jira data at all.
- **Accepted risk.** Some areas are held by one person by design (a vendor integration, a licensed specialist). Mark
  one as expected, with a reason and a review date, and it leaves the map and the headline. It is listed separately
  with who marked it and why, still appears in absence planning and on its issues, and comes back on its review date,
  or sooner if fewer people know it.
- **Admin-only weights.** A Jira administrator can tune the contribution weights; everyone else sees them read-only.

## How it works

The scoring engine, [`src/engine/analyze.js`](src/engine/analyze.js), is pure JavaScript with no Forge imports, and is
unit tested.

1. **Contributions.** For every issue updated in the last 12 months (or the whole project when fewer than 30 issues
   were updated in that window), each person earns a weight once per issue: assignee at any point in the changelog
   **×3**, comment author **×2**, reporter **×1**. Bots, app accounts, integration service accounts and JSM portal
   customers are excluded, so they are never counted as knowing an area or suggested as cover.
2. **Areas.** Keystone groups issues by the structure the project already uses. It picks the first dimension in
   *component → epic → label → issue type* that covers at least 30% of issues. Issues without a value fall through the
   cascade one by one, and sub-tasks inherit their parent's area. Keystone's own `keystone-*` labels are never areas,
   and its knowledge-sharing tasks are left out: creating a task responds to thin coverage, it is not evidence that
   coverage has improved.
3. **Coverage.** 1 contributor is AT RISK. 2 contributors is THIN. 3 or more is still THIN when the top person holds
   70% or more of the area's score (the `top_share` rule). Otherwise the area is COVERED.
4. **Suggested cover.** Candidates are people active in the project who do not already hold 25% or more of the area,
   ranked by overlap: issues in the area, issues linked to it, then issues sharing a label or epic with it. Ties go to
   the lighter current load (open assigned issues), then to someone on the same team, then by name.
5. **Before and after.** A created task stores a snapshot of the area (status, contributors, top share and the
   suggested person's share), which the page shows next to the live numbers.
6. **Plans.** [`src/engine/growth.js`](src/engine/growth.js) turns the map into pairing sessions, handover requests and
   onboarding picks. The pairing scheduler is deterministic for a given day: it books the most fragile areas first,
   on working days, and never puts the same person in two sessions on one day.
7. **Alerts.** [`src/engine/alerts.js`](src/engine/alerts.js) compares each check with the previous one. An area alerts
   only when it is newly AT RISK, still has open work and has at least 3 issues behind it, so a single new issue never
   sends an email. The first check after alerts are switched on is a silent baseline.

## Architecture

| Forge module | What it does | Codegeist bonus track |
| --- | --- | --- |
| `jira:globalPage` (UI Kit) | Coverage map, exposure headline, area detail, *Plan for an absence*, pairing plan, onboarding matrix, tasks, alerts panel, demo data, method panel | - |
| `jira:issueContext` (UI Kit) | *Knowledge cover* panel on every issue, with the handover-note nudge | - |
| `trigger` + `consumer` (Forge events queue) | At-risk alerts: issue events schedule a debounced coverage check | - |
| `rovo:agent` + 5 `action`s | The Keystone agent in Rovo chat | Agents |
| `rovo:mcp` | The same five actions as MCP tools | Atlassian MCP |
| Teamwork Graph (`requestTeamworkGraph`) | Team membership for the suggestion rule | Teamwork Graph |
| Forge KVS | Per-user dataset cache, settings, task snapshots, demo record, alert state and recent changes | - |

```
            Jira issue events                         User (Jira page / issue panel / Rovo chat)
                   |                                               |
           alertTrigger (trigger)                         resolver / Rovo actions
                   |                                               |
     Forge queue, 20 s debounce + lock                   service.js (KVS cache, settings)
                   |                                               |
         alertConsumer -> runCheck ----> jira/fetch.js -> jira/normalise.js -> engine/analyze.js
                   |                                                                |
        engine/alerts.js -> Jira notify (email)                        coverage, suggestions, exposure
```

**Zero egress.** Keystone makes no external network calls and stores nothing outside Atlassian, so it qualifies for
*Runs on Atlassian*.

## Project layout

```
manifest.yml                Forge modules, scopes, runtime
src/index.js                Function entry points: UI resolver, Rovo/MCP actions, alert trigger and consumer
src/service.js              Shared computation, KVS cache, settings, permission checks
src/alerts.js               At-risk alerts: watch settings, debounced check, locking, Jira email
src/engine/analyze.js       Pure scoring engine
src/engine/alerts.js        Pure alert rules and the email text
src/engine/growth.js        Pure pairing, handover and onboarding plans
src/engine/sample.js        Built-in fictional sample dataset (Northwind Payments)
src/jira/fetch.js           Jira REST: search/jql, bulk changelog, comments, users
src/jira/normalise.js       Raw Jira payload -> compact dataset (pure)
src/twg/teams.js            Teamwork Graph enrichment with silent fallback
src/actions/tasks.js        Create a knowledge-sharing task
src/actions/description.js  Atlassian Document Format body for the task (pure)
src/actions/issue.js        Knowledge cover for a single issue, and assignment
src/actions/growth.js       Schedule pairing, request handover notes, onboarding plans and assignment
src/actions/demo.js         Seed and remove labelled demo issues
src/actions/demo-data.js    The demo issue set
src/rovo/actions.js         Rovo actions, also exposed as MCP tools
src/frontend/index.jsx      UI Kit global page
src/frontend/issue.jsx      UI Kit issue panel
static/agent/prompt.md      Rovo agent prompt
static/assets/              App icon
test/                       node:test unit tests
docs/                       Privacy policy, terms, Marketplace listing, submission notes
```

## Getting started

Prerequisites: **Node.js 22.23.4+ or 24.22.1+** (Forge CLI 16 refuses older versions) and an Atlassian account.

```powershell
npm install -g @forge/cli@latest
forge login
git clone https://github.com/Shiva200505/KeyStone.git
cd KeyStone
npm install
npm test
```

The app id in `manifest.yml` belongs to the original author. To deploy your own copy, register a new app id first:

```powershell
forge register
forge lint
forge deploy --environment production
forge install --site <your-site>.atlassian.net --product jira --environment production
```

Use a Forge demo site (`forge site provision`) if you want Rovo; the free developer site has no Rovo. Use
`forge tunnel` for live logs while developing, and `forge logs -e production` afterwards.

The Teamwork Graph scopes (`read:graph:user:atlassian`, `read:graph:team:atlassian`) are granted at install. If they
are not, or the graph is not enabled on the site, Keystone falls back to Jira REST silently.

## Trying it out

1. In Jira, open **Apps → Keystone**. The page opens on your most recently active project.
2. If the project has little history, choose **Sample: Northwind Payments (fictional)** in the project picker. It runs
   the same engine on a fictional eight-person team.
3. To try the full loop on real data, pick a project you administer and click **Seed demo issues** (27 issues, spread
   across you and at least one teammate who can be assigned issues there). Click an at-risk
   area, then **Create knowledge-sharing task**. **Remove demo issues** deletes only issues labelled `keystone-demo`
   (and tasks created on demo areas), after asking you to confirm.
4. Click **Plan for an absence**, pick a person, and see what their leave would uncover.
5. Open an issue in a thin or at-risk area. Under **Apps**, expand **Knowledge cover** and use **Assign to** the
   suggested person. The panel and the coverage map update at once.
6. Click **Pairing plan** to see two proposed sessions per fragile area, and **Schedule** one. Click **Onboarding**,
   pick who is joining, and **Assign** them a first issue. On an issue the only expert holds, the panel asks for a
   handover note.
7. As a Jira administrator, click **Email me when an area becomes at risk**. Create three issues in a new component
   handled by one person: about 20 seconds later Jira sends the alert and the page shows the banner. Outgoing mail
   must be enabled on the site.
8. In Rovo chat, pick the **Keystone** agent and ask *"Where are we thinnest in project XYZ?"*, *"What happens if I am
   away next week?"*, *"Who should take XYZ-12?"* or *"Create a knowledge-sharing task for payments"*. Use `sample`
   as the project to query the sample data.

A Forge app cannot create Atlassian user accounts, so seeded demo issues are spread across you and whoever can already
be assigned issues in the project. With only one person on the site, use the sample dataset.

## Tests

```powershell
npm test
```

62 unit tests run on `node:test` with no Forge runtime: the scoring engine, the Jira payload normaliser, the task
descriptions, the demo data, the alert rules and the pairing, handover and onboarding plans.

## Privacy and security

- Everything a person looks at is read **as the signed-in user**, so nobody sees an issue they could not open in Jira.
  Cached results are stored per user in Forge storage.
- The one exception is at-risk alerts. A Jira administrator switches them on per project, and the background checks
  read that project **as the app**, because no user is behind an issue event. The page shows only area names and
  counts from those checks, the email goes only to the administrators who opted in, and logs carry counts only.
- Changing weights and alert settings requires Jira administrator permission, checked on the server.
- Demo data is offered only where the user can both create and delete issues, so it can always be removed again.

See [docs/PRIVACY.md](docs/PRIVACY.md) and [docs/TERMS.md](docs/TERMS.md).

## Limits

- One project at a time, the last 12 months (whole history for quiet projects), up to 1,500 most recently updated
  issues. Reading stops early on very large projects so the page answers inside Forge's 25-second limit, and the page
  says how many issues it read.
- Comment history for up to 60 issues with very long threads; assignee history via the bulk changelog.
- Coverage is *demonstrated* work in Jira. Knowledge that never touched Jira (pairing, chat, docs) is invisible here.
- Weights are a starting point, not science. They are configurable, and the app shows its working.

## License

[MIT](LICENSE)
