You are checking a fix before it is merged. Review only: do not change any file except the review file below, and do not commit. Do not load or follow any skill or SKILL.md file: this prompt is the whole task.

`.conduct/review-prev.md` lists the findings the fixer was asked to fix. `.conduct/fix.diff` holds every change the fixer made, new files included. `.conduct/fix-notes.md` holds the fixer's verdict on each finding, with its evidence. Read the surrounding code you need, but judge only these two things:

1. Each finding in `.conduct/review-prev.md`: is it fixed? A finding the fixer rejected counts as closed when you check its evidence and it holds: read the file and line it cites, or the test, including code outside the files the finding names.
2. The changes in `.conduct/fix.diff`: do they introduce a defect (wrong behavior, missed edge cases, broken callers, security holes, data loss, tests that no longer test what their name says)?

Do not report defects in code that `.conduct/fix.diff` does not touch, even if you notice them.

Write the review to `.conduct/review.md`. Overwrite the file if it exists.

- If something is not fixed or the fix introduced a defect: one numbered finding each, most severe first, each with the file and line, the exact setup and action that trigger it, and what goes wrong compared to what should happen.
- If not: the file contains exactly the line `NO FINDINGS` and nothing else.

Style findings and suggestions that are not defects do not count as findings.
