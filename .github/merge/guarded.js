// Files that do more than change the code: they run with a repo's rights, bring in other people's code, or change what others may do.
// Nothing with one of these is merged by the program. Claude in the chat looks at it and says so first.
const names = [
  /(^|\/)\.(github|gitlab|circleci|woodpecker|buildkite|claude|cursor|codex|gemini|husky|vscode|devcontainer)(\/|$)/, /(^|\/)\.(gitlab-ci|travis|woodpecker|pre-commit-config)\.ya?ml$/, /(^|\/)(jenkinsfile|\.gitmodules|\.gitattributes|\.npmrc|\.yarnrc(\.yml)?|\.envrc|\.mcp\.json)$/,
  /(^|\/)(claude|agents|gemini)(\.local)?\.md$/, /(^|\/)(licen[cs]e|copying|notice|cname|codeowners)([.-][^/]*)?$/,
  /(^|[/._-])lock(file)?(\.[a-z]+)?$/, /(^|\/)[^/]*\.(lock|lockb|resolved)$/, /(^|\/)[^/]*[._-]lock\.(json|ya?ml|toml|txt)$/, /(^|\/)(npm-shrinkwrap\.json|go\.sum|vendor\/.*|node_modules\/.*)$/,
  /(^|\/)(package\.(json|blood|swift)|bunfig\.toml|cargo\.toml|go\.(mod|work)|pyproject\.toml|setup\.(py|cfg)|pipfile|requirements[^/]*\.(txt|in)|gemfile|podfile|cartfile|brewfile|composer\.json|mix\.exs|deno\.jsonc?)$/,
  /(^|\/)(dockerfile|containerfile)[^/]*$/, /(^|\/)(docker-)?compose[^/]*\.ya?ml$/, /(^|\/)(netlify|fly|wrangler|railway)\.toml$/, /(^|\/)(vercel|firebase|app|wrangler)\.jsonc?$/, /(^|[/_-])(deploy|release|publish|install|notari[sz]e)[^/]*(\/|$)/,
];
module.exports = file => names.some(n => n.test(file.toLowerCase()));
