// The pre-commit hook runs the suite against the staged tree alone, once the
// tasks in .lintstagedrc.mjs have staged their changes. It fails the commit if
// the suite changes a tracked file, rather than staging that change.
export default {
  '*': () => 'npm test'
}
