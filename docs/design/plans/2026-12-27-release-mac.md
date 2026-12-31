# First release of FnQ for the Mac: plan

> **For agentic workers:** the owner said to begin, so this is carried out in one session, task by task (superpowers:executing-plans).

**Goal:** the build that was tried becomes the first public FnQ, without building it again.

**Architecture:** `fnq-publish.yml` is started by hand on `stable` with the number of a run. `finished.mjs` decides whether this run may come out, and `publish.sh` does the rest as before.

**Tech stack:** Node without packages, bash, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-27-releases-design.md`

## Global constraints

- Nothing goes to `build/updates` while run 52114829416 is on its way: a push cancels it.
- Only `stable` can start it. The secret stays in the environment `updates`; the owner enters it.
- The tag of a release points at the commit that was built, not at the one that publishes.

## Review focus

1. The run failed, or its trial was skipped: refused. (Task 1)
2. The run belongs to another workflow or another repository: refused. (Task 1)
3. A file of the app changed between the build and `stable`: refused, with its name. (Task 1)
4. The build is not a part of `stable`: refused. (Task 1)
5. A file was renamed out of the app: its old name counts too. (Task 1)

## Tasks

- [x] **1. May it come out?** `engine/tools/finished.mjs`: `outside(path)` tells whether a file never gets into the app; `judge({ run, jobs, repository, contained, changed })` returns `null` or the reason against it. Called with a run's number it prints the built commit. Tests in `engine/tools/finished.test.mjs`, one for each line of the review focus.
- [x] **2. Publishing it.** `engine/publish.sh <result> [<built commit>]`: the tag points at that commit. `.github/workflows/fnq-publish.yml`: judge, download `FnQ-arm64` of that run, publish. Test in `publish.test.mjs`: the release is made at the built commit.
- [x] **3. What people read.** `docs/releases/browser/0.23.4.8.md`, the section "Download" of `README.md`, `engine/README.md`.
- [ ] **4. At GitHub, each with the owner's yes.** Environment `updates` for `stable` and `engine/*`; the owner enters `FNQ_UPDATE_SECRET`; try the star in the finished build; `stable` and `main` move to this branch; the release.
