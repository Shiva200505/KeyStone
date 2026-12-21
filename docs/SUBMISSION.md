# Codegeist 2026 submission kit: Keystone

Final text for the Devpost form and the video script. Rules: https://codegeist2026.devpost.com/rules.

## Devpost fields

**Name:** Keystone

**Tagline:** Find the people your delivery silently depends on, before they go on leave.

**Category:** Apps for Business Teams

**Bonus prizes entered:** Agents · Atlassian MCP · Teamwork Graph

### Inspiration

Over time, areas of work drift towards single owners. Someone fixes a component once, the next ticket about it goes
to them, and before long they are the only person who knows it. Nobody decides this. On every Jira screen, that person
looks the same as someone on a well-covered team. Managers find out only when that person goes on holiday or
resigns and work stalls.

### What it does

Keystone is one page inside Jira that answers one question: *which areas of our work does only one person know?*
It opens with a single figure for the whole project: how much of the open work sits in areas that only one or two
people know.

- It reads 12 months of project history, or the whole history of a quiet project (assignees from the changelog,
  commenters, reporters), and groups issues by
  the structure the project already uses (component, then epic, then label, then issue type).
- Each area is **at risk** (one person), **thin** (two people, or one person holding 70% or more of the work), or **covered**.
- Opening an area shows who has worked on it and what each score is built from. It also shows what would be waiting
  if the owner were away, and a suggested second person with the reason. Every number clicks through to its issues.
- One button creates a Jira task to spread the knowledge. The task is assigned to the owner, mentions the suggested
  second person, and lists the open work.
- Keystone then closes the loop: the area shows a before-and-after of its coverage (status, people, top share, and the
  second person's share) and is marked **Improving** once the knowledge actually spreads. Keystone's own tasks never
  count as coverage, so creating one cannot make the risk look solved.
- **On every issue:** a *Knowledge cover* panel says which area the issue belongs to and whether it depends on one
  person. If the issue is about to go to that person again, one click gives it to the suggested second person
  instead, with the owner reviewing. Knowledge spreads by doing the work, so this fixes coverage at the cheapest
  possible moment: when the work is assigned. The area's status updates immediately.
- **At-risk alerts, as it happens:** a Jira administrator switches on alerts for a project. Every issue created,
  changed or commented on there schedules a coverage check about 20 seconds later (a burst of edits shares one
  check). When an area comes to depend on one person, Jira emails them straight away with the area, the open work,
  and the suggested second person, and the page flags it as newly at risk. Areas that gain a second person are
  recorded too. A new label with one issue does not email anyone; the alert comes once the area has enough history.
- **Plan for an absence:** before approving leave, a manager picks who is going to be away and sees the areas that
  depend mostly on them, the open work that would wait, who could cover each, and which already have a task.
- **Pairing plan:** for each fragile area, Keystone proposes two pairing sessions on a real open issue: first the owner
  drives, then a week later the second person drives with the owner reviewing. Sessions fall on working days and
  nobody is booked twice on one day, so an owner who is the only person on several areas has their sessions spread
  out. One click schedules it as a Jira task for the second person, due on the first session, with the owner watching.
- **Documentation nudges, in context:** when an issue in an at-risk area is assigned to the only person who knows it,
  the issue panel asks for a 15-minute handover note or a short screen recording while the knowledge is in use, and
  creates the task (with a template: what it does, where things live, how to change it safely, the traps) in one
  click. It asks once per area, then shows the note's status instead of nagging.
- **Onboarding risk matrix:** areas placed by how widely they are known and how much open work they have. Pick who is
  joining and Keystone recommends up to three areas where they would spread knowledge fastest, each with a first issue
  (never one taken from anyone but the area's owner) and the owner as mentor, spread so one expert is not asked to
  mentor everything. One click assigns it.
- **Accepted risk:** some areas are held by one person by design. Anyone can mark one as expected, with a reason and a
  review date, so the map stays about risks the team can act on. Nothing is hidden for good: the area is listed
  separately with who marked it and why, still shows up when planning an absence and on its issues, and comes back on
  its review date, or as soon as fewer people know it than when it was accepted.
- A Rovo agent answers "Where are we thinnest?", "What happens if Priya is away?" and "Who should cover payments?"
  using the same computation, and can create the knowledge-sharing task itself (Rovo asks the user to confirm
  first). The same five tools are exposed through an MCP server.

No configuration, no data entry, no skills matrix to maintain. Declared expertise goes stale the day it is entered.
Keystone measures demonstrated coverage, so it is accurate the day it is installed.

### How we built it

- Forge UI Kit `jira:globalPage` and `jira:issueContext`, one shared Forge resolver, Forge KVS.
- Event-driven alerts: a Jira `trigger` on issue events and a Forge events `Queue` with a delayed `consumer`, so a
  burst of edits costs one check. The rules for "newly at risk" are pure functions with their own tests.
- Jira REST: `search/jql` (paged), `changelog/bulkfetch` (assignee history, with a per-issue fallback), comments, user bulk lookup.
- **Teamwork Graph**: the curated `atlassianUserInTeams` query adds team membership. The suggestion rule uses it
  as a tiebreak ("same team as the current owner"), and the UI shows teams next to contributors. If the graph is
  unavailable, Keystone degrades to Jira REST without an error.
- **Rovo**: `rovo:agent` with five `action` modules (four `GET`, one `CREATE` that writes the Jira task after the
  user confirms), plus a `rovo:mcp` server exposing the same actions as tools.
- A pure, unit-tested engine (62 tests, including one that checks the story the demo data tells) shared by the page, the agent and the MCP tools.
- Pairing, handover and onboarding plans are pure functions too (`src/engine/growth.js`): the scheduler is deterministic
  for a given day, so the tests pin exact dates and check that nobody is double-booked.
- A time budget on every Jira read, so a very large project returns a smaller, labelled map inside Forge's 25-second
  limit rather than timing out.
- Permission-aware: everything a person sees is read `asUser`, and cached results are stored per user. Only alert
  checks read as the app, only for projects a Jira administrator opted in, and they surface area names and counts, not issues.
- Zero egress: no external calls, no data leaves Atlassian.

### Challenges

- **Judges' demo sites are nearly empty.** We solved this three ways. The area cascade falls back to issue type, so
  the map is never blank. A built-in fictional sample dataset runs through the real engine. A seed/remove button writes
  labelled demo issues into a real project. A Forge app cannot create Atlassian users, so the sample dataset is what
  makes a one-user site meaningful.
- **Counting people is not enough.** An area four people touched, where one did 85% of the work, is not covered. The
  `top_share` rule catches it.
- **Not surveillance.** Keystone ranks areas, never people. There are no leaderboards, and the language is about resilience.

### What makes Keystone different

- **It ranks areas, never people.** Other approaches score individuals ("who can we least afford to lose").
  Keystone never produces a list of people. Even the absence planner lists people alphabetically and talks about the
  work they would leave uncovered.
- **It closes the loop and measures it.** A knowledge-sharing task records the area's numbers when it is created, and
  the area then shows before and after. You can see whether the knowledge actually spread, not just that a task exists.
  Keystone's own tasks never count as coverage, so creating one cannot make the risk look solved.
- **It acts where the work is assigned.** Other tools report risk on a dashboard. Keystone also appears on the
  issue itself and turns the next assignment into the fix, so coverage improves without anyone booking a training session.
- **It turns a risk into a plan.** Pairing sessions with dates and roles, a handover note asked for at the moment the
  only expert picks up the work, and new joiners sent where they spread knowledge fastest. Every plan becomes a normal
  Jira task or assignment that the team already knows how to track.
- **Every number is traceable.** Each score opens the issues behind it, and Jira administrators can tune the weights.
- **Zero setup.** No skills matrix, no away list to maintain, no configuration.

### Accomplishments

- Works on a clean site within seconds of install.
- Every number is explainable and traceable to issues.
- One computation behind three surfaces: the page, Rovo and MCP.
- A measurable before-and-after for every knowledge-sharing task, visible in the page and in Rovo answers.

### What we learned

- **Coverage is about evidence, not headcount.** Counting people per area calls an area "covered" even when one person
  still does almost all of the work. The top-share rule, and a "low evidence" label for areas with fewer than three
  issues, keep the map honest.
- **A metric changes behaviour, so it has to be hard to game.** Once Keystone could create knowledge-sharing tasks, the
  obvious shortcut was letting those tasks count as coverage. We excluded them, and we compare before and after, so the
  only way to improve a score is for a second person to actually do the work.
- **Plans need to be checked the way a person would read them.** Seen side by side, the pairing plan and the onboarding
  plan once gave the same issue to two different people, and onboarding sent a new joiner back to an area they had
  already started. Testing against the live site, not just unit tests, caught both.
- **Empty sites shape the design.** Judges, trial users and new teams start with almost no history. The issue-type
  fallback, the fictional sample team and the seed/remove button exist because a blank map teaches nothing.
- **Forge rewards keeping the logic pure.** One pure engine behind the page, the issue panel, Rovo and MCP meant every
  surface gave the same answer and could be tested with no Forge runtime.

### What's next

Coverage trend over time for the whole project, cross-project rollups for program leads, and Confluence runbook linking.

### How Keystone meets the Forge requirement

Keystone is a Forge app (`manifest.yml`) running entirely on Atlassian infrastructure. It uses the `jira:globalPage`,
`jira:issueContext`, `trigger`, `consumer`, `rovo:agent`, `action` and `rovo:mcp` modules, and Forge functions, resolvers and KVS storage. It integrates with
Jira (REST API reads and writes), Rovo (agent and actions), Teamwork Graph (`requestTeamworkGraph`) and MCP (`rovo:mcp`).

### Bonus evidence

| Track | Evidence |
| --- | --- |
| Agents | `rovo:agent` `keystone-agent` with actions `keystone-thinnest-areas`, `keystone-away-impact`, `keystone-suggest-cover`, `keystone-issue-advice` ("who should take PAY-123?") and `keystone-create-task` (`CREATE`, user-confirmed) (manifest.yml). Video 2:20. |
| Atlassian MCP | `rovo:mcp` `keystone-mcp` exposing the same five actions as tools (manifest.yml). |
| Teamwork Graph | `src/twg/teams.js`: `api.asUser().requestTeamworkGraph` with curated query `atlassianUserInTeams`, scopes `read:graph:user:atlassian`, `read:graph:team:atlassian`. |

### Install link and testing instructions

Installation link (production environment, Jira):

https://developer.atlassian.com/console/install/995c6973-6b0a-4e63-a58d-d755c34c01c5?signature=AYABeEkUwHeFeFj6VQJ0f%2FvPcpkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBOGST5kB9O%2FpCdPwxrTTRlgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOXAH2uHx3tonO2g8gIBEIA7e6NdCpvI3naa8X0i%2BCKx79ER4QdMIw2Ki%2FV2yMfSWRfJOwXE0mT8L7RirYZPwzOBcsEUyHoXlk5Sm3MAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFgxYTfKOOUzZ9rgRIdQ6ZIAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMSLgnULsBq36TfifvAgEQgDvYPkDLqspRRqYIK5XQyesbV%2FaYJjJXXOh%2F8ti5AVWSw2QAn4%2Bb1RO6k4LcJ3BiVrlFpeGTvDbMilP%2BYQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAYAuRpewpUIVU2Tb4GTKbgkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzjHBB%2BKnhKfQDF%2BZcCARCAO%2FGFNzxl0h6eSgZlkmBCMYzMHbf9Njlladko3LQrbqU9%2Fwv0YKyJvz7gTX2Xuigtdf2Nsa3QxTHyk4xNAgAAAAAMAAAQAAAAAAAAAAAAAAAAAK2rKM8usG%2B5xGpP66lZ90v%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLff8eCRYoCEMTmdlRf4XCy2Aulzc6k%2BZS2TXSZ0us0sqDKWPxIS08pTB8GpseBR6QN9kAUf6eXUvjI6c9byhrVdIU%3D&product=jira

Paste the link and the steps below into the Devpost testing-instructions field. Nothing else needs installing or
configuring: no API keys, no external services, and no data leaves the judge's site.

1. Open the link, choose your Jira site, and approve the permissions. Then in Jira open **Apps → Keystone**.
2. **No data needed:** in the project picker choose **Sample: Northwind Payments (fictional)**. It runs the real engine
   on a fictional eight-person team. Open **Payments Gateway** to see who has worked on it, what is waiting if they were
   away, and the suggested second person. Try **Plan for an absence** (pick Priya Raman), **Pairing plan** and
   **Onboarding** (pick Alex Rivera). The sample is read-only, so its write buttons are disabled.
3. **Full loop on real data:** pick a Jira project you administer (a new empty Scrum or Kanban project is fine) and click
   **Seed demo issues**. This creates 27 issues labelled `keystone-demo`. Then:
   - open the at-risk **payments** area and click **Create knowledge-sharing task**;
   - in **Pairing plan**, click **Schedule** on a row (creates a task due on the first session);
   - in **Onboarding**, pick a person and click **Assign** on a first issue;
   - open the at-risk **ledger** area, click **This is expected**, give a reason and save: it leaves the headline and
     appears under **Expected to have one owner**; open it again and click **Put back on the map** to undo;
   - open any demo issue in the payments or ledger area: under **Apps → Knowledge cover**, use **Assign to** the
     suggested person, or, on an issue assigned to the only expert, **Ask … for a handover note**.
4. **Alerts (optional, Jira administrators):** click **Email me when an area becomes at risk**. Create three issues with a
   new label, all assigned to one person; about 20 seconds later the page shows a "newly at risk" banner and Jira emails
   you (the site's outgoing mail must be enabled).
5. **Rovo:** in Rovo chat choose the **Keystone** agent and ask *"Where are we thinnest in sample?"*, *"What happens if
   Priya is away in sample?"* or *"Who should cover payments in PAY?"* (use your own project key). The same five tools are exposed
   through the `keystone-mcp` MCP server.
6. **Clean up:** click **Remove demo issues**. It deletes only issues labelled `keystone-demo` and Keystone's own tasks
   on demo areas, after asking you to confirm.

Seeding spreads the 27 issues across the people who can be assigned issues in the project, so it needs at least one
teammate besides you (a Forge app cannot create users). On a one-person site, use the sample project for the
multi-person view; everything else works the same.

## Video script (target 3:50, hard limit 5:00)

| Time | Shot | Voice-over |
| --- | --- | --- |
| 0:00-0:20 | Leave request in a calendar, then Jira board | "A manager is approving two weeks of leave. Nothing in Jira tells them that the person leaving is the only one who has ever touched the payments gateway." |
| 0:20-0:35 | Apps → Keystone; headline appears | "Keystone reads the project's history in Jira. No setup. Most of our open work sits in areas only one or two people know." |
| 0:35-0:50 | Plan for an absence → pick the person | "Before I approve this leave: these are the areas that depend on them, the work that would wait, and who could cover each one." |
| 0:50-1:45 | Open Payments Gateway; click the score; click "Waiting if … were away" | "One person, every issue. Here is what their score is built from, and every number opens the issues behind it. This is what would be waiting if they were away." Show Mobile SDK: "Four people touched this, but one holds 84% of the work, so it is thin, not covered." |
| 1:45-2:20 | Create knowledge-sharing task, open it in Jira, return; card shows Task KEY · status | "One click creates a task for the owner, names the suggested second person and why, and lists the open work. Keystone keeps a snapshot, so the area shows before and after: once the second person works in the area, it moves from at risk to thin and is marked Improving." |
| 2:20-2:40 | Open MP payments issue → Apps → Knowledge cover → *Assign to …* → panel turns green; back on the map payments is now Thin | "Better still, fix it where the work is assigned. On any issue in a fragile area, Keystone says who it depends on and gives the issue to a second person in one click. The map updates immediately: payments is no longer at risk." |
| 2:40-3:00 | Rovo chat with Keystone agent: "Who should cover Fraud Rules?" then "Create the task" → Rovo's confirm card | "The same engine answers in Rovo, and the agent can act: it creates the task once I confirm. The same tools are exposed over MCP. Teamwork Graph adds teams, so suggestions favour a teammate." |
| 3:00-3:20 | Keystone page: At-risk alerts panel shows *On*. Create the third issue in a new label (for example refund-disputes, all three assigned to one person). Wait about 20 seconds (speed up in the edit), then refresh: the yellow "1 area newly at risk" banner. Cut to the inbox: the email "Keystone: refund-disputes in MP now depends on one person" | "And it works without anyone opening the page. When an area comes to depend on one person, Keystone notices within seconds of the change and emails the people who asked to know, naming the second person to bring in. The moment to act is when the risk appears, not at the next review." |
| 3:20-3:40 | Click *Pairing plan*: owner and partner with two dated sessions, click *Schedule*. Then *Onboarding*: the matrix, pick a new joiner, three areas with a first issue and a mentor | "Keystone turns the risk into a plan: two pairing sessions on real work, spread so nobody is double-booked, and for anyone joining, the areas where a new pair of hands spreads knowledge fastest, with a first issue and a mentor." |
| 3:40-3:50 | Back to map | "Keystone is for managers, delivery leads and operations. Its limit: it only sees work that happened in Jira. It measures coverage, never people." |

Before recording the alerts shot: on the Keystone page, switch on alerts for the project as a Jira administrator (this records today's areas, so only new changes alert); make sure Settings > System > Outgoing mail is *Enabled*; create the first two issues of the new label beforehand so the third one, on camera, is the one that tips the area into at risk (an area needs 3 issues before it alerts). Jira can hold emails for a minute or two, so record the inbox shot separately.

No third-party trademarks or unlicensed music.
