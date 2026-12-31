// .github/merge/merge.js in a repo where merges follow by themselves. .github/workflows/merge.yml starts it from main each time the tests
// have ended. It takes nothing from the run that started it: it looks at every open pull request afresh and merges those that may go in.
const { GITHUB_REPOSITORY = "" } = process.env, [owner, repo] = GITHUB_REPOSITORY.split("/");
const ready = require("./ready.js"), { No, pages } = ready, MOST = 5;
if (owner !== "gabe-ochoa" || !repo) { console.log("This isn't one of Gabe's repositories."); process.exit(1); }
const { green, putIn } = ready({ owner, read: [repo], merge: [repo] });
let merged = 0, broke = false;
for (const { number } of pages(`repos/${owner}/${repo}/pulls?state=open`)) {
  if (merged >= MOST) break;
  try { const it = green(repo, number); putIn(it, number); merged++; console.log(`${number}: merged at ${it.head}, ${it.good} tests green.`); }
  catch (e) { if (!(e instanceof No)) { broke = true; console.log(`${number}: ${e.message}`); } else console.log(`${number}: not now, ${JSON.stringify(e.message)}`); }
}
process.exit(broke ? 1 : 0);
