# Writing Klasownia docs

- Describe only current behavior. Skip past behavior, changelogs, plans and
  comparisons like "now" versus "previously".
- Start with the reader's task and working directory.
- Show one supported path. Give an alternative only if the reader must choose.
- Warn before a step can overwrite a save or cause other data loss.
- Use active verbs, exact paths and concrete examples. Avoid hype and em dashes.
- Put runnable commands in fenced blocks with a language tag.
- Link to the source, such as the [testing policy](testing.md), instead of
  repeating instructions.
- Use one H1, sentence-case headings and short paragraphs. Wrap near 80 columns.
- Check commands from the stated directory. Verify links and heading anchors.
- Read the diff before sharing. Cut filler and implementation walkthroughs.
- From the repo root, run `node_modules/.bin/prettier --check docs/`.
