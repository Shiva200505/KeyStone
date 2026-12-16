# Keystone privacy policy

_Last updated: 16 December 2026_

Keystone is an Atlassian Forge app published by Shiva200505 ("we").

## What Keystone reads

Keystone reads, through Atlassian's APIs and **as the signed-in user**:

- Jira issues updated in the last 12 months in the project you select (the whole history for a quiet project): summary, status, issue type, components,
  labels, parent, issue links, reporter, assignee, assignee change history and comment authors (not comment text);
- Jira user display names and account types;
- Atlassian Teams membership from the Teamwork Graph, when your admin has granted it.

You only ever see issues you could already open in Jira.

**At-risk alerts** are the one exception. When a Jira administrator switches them on for a project, Keystone reads
that project as the app (not as a user) about 20 seconds after an issue there is created, changed or commented on, to
check whether an area has come to depend on one person. The page shows only the area's name and counts from these
checks. The alert email goes only to the administrators who switched alerts on. Switching alerts off stops the checks.

## What Keystone stores

Keystone stores data only in Atlassian Forge storage on your site:

- a cache of the computed dataset, per user and per project, refreshed on demand and after 24 hours;
- the scoring weights chosen on your site;
- for projects with alerts on: the IDs of the areas currently at risk, the account IDs of the people who get alerts,
  and the last 20 changes (area name, status and counts);
- a record of knowledge-sharing tasks it created (including the Atlassian account IDs of the area owner and the
  suggested second person, so it can show progress) and of demo issues it seeded.

These records contain Atlassian account IDs and display names and can be kept for longer than 24 hours. They never
leave your site's Forge storage.

Keystone makes **no external network calls**. No data leaves Atlassian's infrastructure, and nothing is sent to us or
to any third party. Keystone does not use AI models beyond Rovo, which runs within Atlassian.

## What Keystone writes

Only when you click a button: knowledge-sharing tasks (Jira issues); a new assignee on an issue, when you choose
**Assign to …** in the Knowledge cover panel; and labelled demo issues (with two short comments) that you can remove.
Every write runs as you, so Jira applies your own permissions. Alert emails are sent by Jira's own notification
service, as the app, to the people who switched alerts on.

## Retention and deletion

Uninstalling Keystone removes its Forge storage, following Atlassian's Forge data retention policies. Issues Keystone
created stay in Jira until you delete them.

## Contact

Questions, problems or data requests: open an issue at https://github.com/Shiva200505/KeyStone/issues
