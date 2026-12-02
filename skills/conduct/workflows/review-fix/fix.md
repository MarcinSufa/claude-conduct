Fix the defects listed in `.conduct/review.md`. If that file contains only `NO FINDINGS`, change nothing and exit.

For each finding:

1. Check the claim against the code. If it is wrong, leave the code as is and say why in one line in your output.
2. Write a test that reproduces it and see it fail.
3. Fix the root cause in the shared code, not only the caller named in the finding.

Then write `.conduct/fix-notes.md`, overwriting it: one numbered line per finding, in the review's order, saying fixed (with the test that proves it) or rejected (with the evidence: a test that passes without a change, or the file and line that already handle it). The next reviewer reads only these notes and your diff.

Do not edit or delete the review file, and do not weaken or delete existing tests. Do not commit. When the tests pass, exit.
