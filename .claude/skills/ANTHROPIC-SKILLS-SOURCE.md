# Anthropic skills: source record

Four skills in this folder are unmodified copies from the official Anthropic repository.
`devops` and `engineer` are project-authored and not covered here.

| Field | Value |
|---|---|
| Repository | https://github.com/anthropics/skills |
| Commit | `e4bb5d960d87126ff3b3a8af1a104b7db67560ba` (was `main` HEAD at install) |
| Installed | 2026-11-28 |
| Method | fetched by exact commit SHA (not by branch), sparse checkout of `skills/<name>`, `core.autocrlf=false` |
| Local changes | none; each folder is byte-identical to upstream (all 78 files verified against the commit's git blob hashes) |

| Skill | Upstream path | Files | Bytes | Git tree hash at commit |
|---|---|---|---|---|
| doc-coauthoring | `skills/doc-coauthoring` | 1 | 15,815 | `d9df960e61fe2bafe9183e37de6f9f6b73b74087` |
| pptx | `skills/pptx` | 58 | 1,199,661 | `1c0176bffc8752e4c4a22eaa8e142a55cc178990` |
| theme-factory | `skills/theme-factory` | 13 | 144,094 | `e05534d132fb1b21f9917840874758e30f0a9b1a` |
| webapp-testing | `skills/webapp-testing` | 6 | 22,394 | `5ffb7dc66b9fd4c25c3e400a4c00da99a349b714` |

Licenses: each skill's upstream `LICENSE.txt` is kept where upstream ships one (pptx, theme-factory, webapp-testing).

## Reproduce or verify (Git Bash)

```bash
SHA=e4bb5d960d87126ff3b3a8af1a104b7db67560ba
D=$(mktemp -d)
git -C "$D" init -q
git -C "$D" config core.autocrlf false
git -C "$D" remote add origin https://github.com/anthropics/skills.git
git -C "$D" sparse-checkout set skills/doc-coauthoring skills/pptx skills/theme-factory skills/webapp-testing
git -C "$D" fetch -q --depth 1 --filter=blob:none origin "$SHA"
git -C "$D" checkout -q FETCH_HEAD
for s in doc-coauthoring pptx theme-factory webapp-testing; do
  diff -r "$D/skills/$s" ".claude/skills/$s" && echo "identical: $s"
done
```

Run from the repo root. Use cone-mode `sparse-checkout set` paths without a leading `/`: Git Bash rewrites `/skills/...` into a Windows path.

## Updating later

Re-run the block above with a new SHA, review the upstream diff, replace the four folders whole, then update this file. Do not edit files inside the skill folders. Put local notes outside them so the next update stays a clean replace.

## Two `pptx` skills

A user-level `pptx` is also synced from claude.ai and shows as `anthropic-skills:pptx`. It is a different version from the one here. Their descriptions overlap, so say which one you want:

- project copy (this folder): `/pptx`, or "use the project pptx skill"
- synced copy: `/anthropic-skills:pptx`
