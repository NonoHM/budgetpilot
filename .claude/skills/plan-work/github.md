# GitHub: elements, commands, methods

Read on 2026-12-28 at docs.github.com and by calling the REST API.

## Which element for which fact

| Fact | Element | Trap |
| :- | :- | :- |
| Which release | Milestone, its goal in the description | A theme ("security", "polish") never closes. Themes are labels |
| Not in a release | One "later" milestone, or none | It grows without end: see the batch in SKILL.md |
| Parts of a large piece | Sub-issues, one pull request each | |
| Order | "Blocked by" between issues | Written in a comment, no view shows it |
| Kind | Label or issue type | A priority label set by an agent is an opinion |
| End of the work | `Closes #N` in the pull request, the word repeated for each issue | English only, and only when the pull request targets the default branch |
| Overview | Project board | A second copy of the same facts goes stale. Let its built-in workflows move the cards |

## Commands

`gh issue` and `gh project` use GraphQL. Where it is refused, as in some cloud sessions, the REST calls below do the same.

```bash
R='repos/{owner}/{repo}'   # gh fills the braces inside a clone
gh api "$R/milestones" --jq '.[] | [.number, .title, .open_issues, .closed_issues, .description] | @tsv'
# Every open issue, those without a milestone too, with the start of its text: a blocker may have a calm title.
gh api "$R/issues?state=open&per_page=100" --jq '.[] | select(.pull_request | not) | "#\(.number) [\(.milestone.title // "none")] \(.title)\n  \(.body // "" | gsub("\\s+"; " ") | .[:300])"'
gh api "$R/issues" -f title='...' -F body=@issue.md -F milestone=3
gh api -X PATCH "$R/issues/42" -F milestone=4                                     # move to another release
gh api -X PATCH "$R/issues/42" -f state=closed -f state_reason=not_planned        # or completed, duplicate
ID=$(gh api "$R/issues/43" --jq .id)                                              # the id, not the number
gh api "$R/issues/42/sub_issues" -F sub_issue_id="$ID"
gh api "$R/issues/42/dependencies/blocked_by" -F issue_id="$ID"
```

Lists stop at 100: ask for `&page=2` until a page is empty. A long list: read it into a file, then search the file.

**Boards** belong to a user or an organization, not to a repository (`/users/{username}/projectsV2/...`, `/orgs/{org}/projectsV2/...`). A session limited to repositories cannot reach them. Keep every fact on the issue, let the board follow, and say that you did not see the board.

## Which method

| Situation | Method | What it uses |
| :- | :- | :- |
| One person or a small team, a product with versions | **Goal and batch**, the default of this skill: a goal per release, then one batch of small fixes | Milestones |
| Requests come in all the time, no versions | **Flow**: one ordered list, few items in progress, finish before starting | Board with a limit per column |
| Several people who must agree on a rhythm | **Fixed periods**: choose what enters, what does not fit goes out | Iteration field |
| Many users who report defects each day | **Fix or refuse**: each report is fixed within days or closed, none is stored | Triage in turns |

Do not mix two methods in one tracker. Fix the date or fix the scope, never both. Where every merge goes live, as often in a flow, the owner's word for a release becomes their word on merging.

## With a release tool

With release-please, a release pull request collects what is merged. Merging it publishes: that is the owner's word. `feat` raises the minor version, `fix` the patch, `!` the major. A `chore` or `ci` commit alone opens no release. Another number: `Release-As: x.y.z` in the body of a commit. Wrong note after the merge: a `BEGIN_COMMIT_OVERRIDE` block in the body of the merged pull request.

## Where this comes from

- Bugs are not urgent by nature; drop everything only for a crisis such as lost data. [Shape Up, chapter 8](https://basecamp.com/shapeup/2.2-chapter-08)
- The opposite choice, no bug backlog at all: fixed within 7 days or refused. [Linear, zero-bugs policy](https://linear.app/now/zero-bugs-policy)
- Agents auditing 20 repositories: under 9% of their findings match what maintainers fixed, while judges find 85% of them valid. [PROBE, arXiv 2610.35987](https://arxiv.org/abs/2610.35987), preprint, abstract read
- Agents change code where nothing should change in 35 to 65% of such tasks, unless doing nothing is named as a success. [FixedBench, arXiv 2605.07769](https://arxiv.org/abs/2605.07769), preprint, abstract read
- One source of truth, small issues, dependencies. [GitHub, best practices for Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/best-practices-for-projects)
- [release-please](https://github.com/googleapis/release-please), README
