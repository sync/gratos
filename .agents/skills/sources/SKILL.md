---
name: sources
description: Open pull requests on Sources, the private code host on this Mac, wait for its council's review, fix what it finds and merge. Use in a repository whose `origin` starts with `sources:` or `ssh://sources/`, or when asked to work with Sources, the council, `sources pr`, or a link to `sources.localhost`.
---

# Sources

Sources hosts this repository. Pull requests are opened and reviewed there, not on GitHub or GitLab. Three models review each one: Claude, Codex and Neon.

`git remote get-url origin` starts with `sources:` or `ssh://sources/` when a repository is on Sources. If `sources` isn't found, or says that it isn't running, tell the owner and stop.

## Get a change in

1. Commit on a branch of its own. Run the repository's tests first: a round of the council takes minutes.
2. `sources pr create --title "…" --body "…"` pushes the branch and opens the pull request. Use the number that it prints in every command after this. Say what changes, and how you know that it works.
3. `sources pr wait <number> --json` returns when the review and the checks are done. It exits with 0 when it can merge or is merged, 1 when something blocks it, and 2 when time ran out. Then wait again, unless `review.isCurrent` is true and a member in `review.council` is `missing`: tell the owner who and why, and stop. When `review` is null there are no results, and `blockedBy` says why. If it only says that the council hasn't reviewed this commit, the owner has turned automatic reviews off: ask with `sources pr review <number>`, after each push too. A review can take half an hour, so wait in the background if you can.
4. Read `blockedBy`, `review.findings` and `checks`. Look at each finding in the code before you change anything: the council can be wrong.
5. Fix what is right, with a test that fails without the fix, and commit it. Don't push yet.
6. Answer what is wrong: `sources pr comment <number> --finding <id> "…"`. Use the id as given, such as `1:f3`. The council reads the answers when the next round starts, so write them all before you push.
7. Push once, with everything in it: `git push --no-follow-tags --recurse-submodules=no origin refs/heads/<branch>:refs/heads/<branch>`. That starts the next round. With nothing to push, `sources pr review <number>` starts it: an answer alone doesn't.
8. Wait again. Stop when nothing blocks it, when only the owner can settle what is left, such as a disputed finding or a member that is signed out, or when it has had all its reviews: three, unless the owner chose another number. Then only the owner can ask for another. Say which it was, and what is left. Don't open a second pull request to get more.

## Merge

`sources pr merge <number>` works where the owner lets agents merge. Elsewhere use `sources pr merge <number> --web`, which leaves it to the owner. Never merge past what blocks a pull request, and never dismiss a finding yourself: both are the owner's.

## Don't

- Don't push to GitHub or GitLab, or open a pull request there. Publishing is the owner's act.
- Don't force-push `main`, or change Sources' settings or its files in `~/.sources`.
- Don't put a secret in a commit, a title, a description or a comment. Sources refuses a push that holds one, but nothing searches what you write in the others, so look through a log before you paste it. A secret that got out has to be replaced where it came from.

`sources pr --help` lists the rest. The owner can read the full guide at <http://sources.localhost:7780/docs/agents>. It needs their sign-in, so you can't.
