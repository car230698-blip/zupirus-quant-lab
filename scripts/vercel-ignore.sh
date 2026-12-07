#!/bin/bash
# Vercel Ignored Build Step: exit 0 skips the build, exit 1 runs it.

web_paths=(
  'src/'
  'api/'
  'server/'
  'shared/'
  'public/'
  'proto/'
  'convex/'
  'CHANGELOG.md'
  'docs/docs.json'
  'docs/snapshots/'
  'scripts/shared/prediction-country-language.json'
  'scripts/build-crawlable-corpus.mjs'
  'scripts/unranked-country-inventory.mjs'
  'scripts/build-use-cases.mjs' 'scripts/data/use-case-workflows.mjs'
  'scripts/build-accuracy-page.mjs'
  'scripts/build-situation-page.mjs'
  'scripts/situation-page/'
  'scripts/slugify.mjs'
  'scripts/build-comparison-pages.mjs'
  'scripts/comparison-page-narratives.mjs'
  'scripts/comparison-shortlist.mjs'
  'scripts/build-research-reports.mjs'
  'scripts/build-sitemap.mjs'
  'scripts/discover-content-corpus-pages.mjs'
  'scripts/crawlable-live-tools.mjs'
  'scripts/crawlable-chokepoint-live.mjs' 'scripts/vite-build-warning-policy.mts' 'vendor/' 'scripts/vendor/'
  'scripts/crawlable-sources-page.mjs'
  'scripts/country-related-links.mjs'
  'scripts/data/country-centroids.json'
  'scripts/related-reading.mjs'
  'scripts/data/related-reading.json'
  'scripts/chokepoint-page-content.mjs'
  'scripts/live-pages/'
  'scripts/build-live-topic-pages.mjs'
  'scripts/data/crisis-editorial.json'
  'scripts/data/search-links/'
  'scripts/search-links.mjs'
  'scripts/lib/search-links.mjs'
  'scripts/lib/main-module.mjs'
  'scripts/check-crawlable-live-pulse.mjs'
  'scripts/github-stars-snapshot.mjs'
  'scripts/source-origin.mjs'
  'scripts/source-origin.d.mts'
  'scripts/generate-inventory-facts.mjs'
  'scripts/docs-stats.mjs'
  'scripts/source-attribution.mjs'
  'scripts/vercel-ignore.sh'
  'package.json'
  'package-lock.json'
  'vite.config.ts'
  'tsconfig.json'
  'tsconfig.api.json'
  'vercel.json'
  'middleware.ts'
  '*.html'
)

previous=${VERCEL_GIT_PREVIOUS_SHA:-}
head=$(git rev-parse HEAD 2>/dev/null) || exit 1

# A redeploy can change environment settings without changing Git.
if [ -n "$previous" ] && [ "$previous" = "$head" ]; then
  echo "Building: redeploy of the last deployed commit"
  exit 1
fi

if [ "${VERCEL_GIT_COMMIT_REF:-}" = main ]; then
  # Compare production with the last successful deployment.
  base=$previous
else
  # A preview compares the entire branch. Use the prior deployment in shallow clones.
  base=$(git merge-base HEAD origin/main 2>/dev/null) || base=$previous
fi
[ -n "$base" ] && git cat-file -e "$base^{commit}" 2>/dev/null || exit 1

# A changed path or a Git failure both require a build.
if git diff --quiet "$base" "$head" -- "${web_paths[@]}"; then
  echo "Skipping: no web-relevant changes"
  exit 0
fi
exit 1
