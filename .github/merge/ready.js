// When may a pull request go in? No model in here. It asks GitHub each time and remembers nothing. The same file stands in Gabe's private
// repository for his agents and, for a repo where merges follow by themselves, in that repo under .github/merge/.
const { spawnSync } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path");
const guarded = require("./guarded.js");
const FILES = 100, READY = "Ready to go in.";  // GitHub lets nobody approve his own, so the owner's own get a comment with this line
class No extends Error {}
const no = why => { throw new No(why); };
const wait = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.READY_WAIT || 5000));

function api(where, { method = "GET", body, query = {} } = {}) {
  const r = spawnSync("gh", ["api", "-X", method, where, ...Object.entries(query).flatMap(([k, v]) => ["-f", `${k}=${v}`]), ...(body ? ["--input", "-"] : [])], { input: body && JSON.stringify(body), encoding: "utf8", maxBuffer: 1e8, timeout: 60e3 });
  if (r.status !== 0) no(`GitHub refused ${method} ${where}: ${(r.stderr || r.stdout || "").trim().slice(0, 300)}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}
const pages = (where, pick = x => x) => { const all = []; for (let page = 1; page <= 10; page++) { const some = pick(api(where, { query: { per_page: 100, page } })); all.push(...some); if (some.length < 100) return all; } return no(`GitHub's list ${where} is too long`); };

/** owner: whose approval counts. read: repos that may be reviewed. merge: repos where a program may merge. */
module.exports = ({ owner, read, merge }) => {
  /** The pull request as GitHub has it now. Whatever is unusual about it stops here. */
  function look(repo, number) {
    if (!read.includes(repo)) no(`${repo} isn't on the list`);
    if (!Number.isInteger(number) || number < 1) no("that isn't a number of a pull request");
    const at = `repos/${owner}/${repo}`, r = api(at), p = api(`${at}/pulls/${number}`);
    if (r.private !== false || r.visibility !== "public") no("the repository isn't public");
    if (r.owner.login !== owner || r.fork || r.archived) no("the repository isn't Gabe's own, or it is a fork or put away");
    if (p.state !== "open" || p.draft) no("it is closed or a draft");
    if (p.base.ref !== r.default_branch || p.base.repo.full_name !== `${owner}/${r.name}`) no("it doesn't go to the main branch");
    return { at, r, p, head: p.head.sha, own: p.user.login === owner };
  }

  /** Main and the pull request as they are now, and the two merged, made here afresh. */
  function together(repo, number, head, then) {
    const box = fs.mkdtempSync(path.join(os.tmpdir(), "public-review-")), from = process.env.LOOK_FROM ? path.join(process.env.LOOK_FROM, repo) : `https://github.com/${owner}/${repo}`;
    const git = (...args) => { const r = spawnSync("git", ["-C", box, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Claude", "-c", "user.email=noreply@anthropic.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", timeout: 180e3, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }); return r.status === 0 ? r.stdout.trim() : no(`git ${args[0]} didn't work: ${(r.stderr || "").trim().slice(-200)}`); };
    try {
      git("init", "-q", "--bare");
      const main = /^ref: (refs\/heads\/\S+)\tHEAD$/m.exec(git("ls-remote", "--symref", from, "HEAD"))?.[1] || no("there is no main branch");
      git("fetch", "-q", "--no-tags", from, `+${main}:refs/x/main`, `+refs/pull/${number}/head:refs/x/head`, `+refs/heads/claude/test-${number}*:refs/x/test-${number}*`);
      const at = git("rev-parse", "refs/x/main"), refs = git("for-each-ref", "--format=%(refname)");
      if (git("rev-parse", "refs/x/head") !== head) no("it got a new commit just now");
      const tree = git("merge-tree", "--write-tree", "--no-messages", at, head).split("\n")[0];
      return then({ git, from, main: at, tree, test: refs.split("\n").includes(`refs/x/test-${number}`) ? git("rev-parse", `refs/x/test-${number}`) : null });
    } finally { fs.rmSync(box, { recursive: true, force: true }); }
  }

  /** A pull request that we approved as it stands now and that a program may merge. */
  function agreed(repo, number) {
    if (!merge.includes(repo)) no(`nothing on ${repo} is merged by a program`);
    const { at, r, p, head, own } = look(repo, number);
    if (r.has_pages) no("a website hangs on its main branch");
    const said = pages(`${at}/pulls/${number}/reviews`), last = new Map();
    for (const s of said) if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(s.state)) last.set(s.user?.login, s);
    const his = said.filter(s => s.user?.login === owner && s.commit_id === head);
    if (own ? !his.filter(s => s.body).pop()?.body.startsWith(READY) : !his.some(s => s.state === "APPROVED" && last.get(owner) === s)) no("the approval doesn't stand on GitHub on this commit");
    if ([...last.values()].some(s => s.state === "CHANGES_REQUESTED")) no("somebody asked for a change");
    if (p.changed_files > FILES) no(`it changes more than ${FILES} files`);
    const files = pages(`${at}/pulls/${number}/files`), touchy = files.flatMap(f => [f.filename, f.previous_filename]).filter(n => n && guarded(n));
    if (files.length !== p.changed_files) no("GitHub's list of its files isn't whole");
    if (touchy.length) no(`it does more than change the code, so Claude in the chat decides: ${JSON.stringify(touchy.slice(0, 5))}`);
    for (const f of files) {  // GitHub gives no patch for a file that is too large or no text, so nobody read that one
      if (typeof f.patch === "string" || f.status === "removed") continue;
      const name = n => n.split("/").map(encodeURIComponent).join("/");
      if (f.status === "renamed" && f.previous_filename && api(`${at}/contents/${name(f.previous_filename)}?ref=${p.base.sha}`).sha === f.sha) continue;  // the very same file under another name
      no(`nobody could read ${JSON.stringify(f.filename)}, so Claude in the chat decides`);
    }
    return { at, p, head };
  }

  /** ... and whose tests are green, so that it may go in now. */
  function green(repo, number) {
    const { at, p, head } = agreed(repo, number);
    // Tests count on the commit itself, or on our test branch if that is exactly this commit together with main as it is now.
    const on = [head, ...together(repo, number, head, ({ git, main, tree, test }) => test && git("rev-parse", `${test}^{tree}`) === tree && git("rev-list", "--parents", "-1", test) === `${test} ${main} ${head}` ? [test] : [])];
    const runs = on.flatMap(c => pages(`${at}/commits/${c}/check-runs`, x => x.check_runs)), states = on.flatMap(c => api(`${at}/commits/${c}/status`).statuses);
    const good = runs.filter(c => c.conclusion === "success").length + states.filter(s => s.state === "success").length;
    if (runs.some(c => c.status !== "completed" || !["success", "neutral", "skipped"].includes(c.conclusion)) || states.some(s => s.state !== "success")) no("not all of its tests are green");
    if (!good) no("it has no tests that ran on this commit, alone or together with today's main");
    // Right after main has changed GitHub doesn't know yet whether it conflicts, and works it out only because somebody asks.
    let now = p;
    for (let n = 0; n < 8 && (now.mergeable == null || now.mergeable_state === "unknown"); n++) { wait(); now = api(`${at}/pulls/${number}`); }
    if (now.head.sha !== head) no("it got a new commit just now");
    if (now.state !== "open" || now.draft || now.base.ref !== p.base.ref) no("it changed just now");
    if (now.mergeable !== true || now.mergeable_state !== "clean") no(`GitHub doesn't call it ready (${now.mergeable_state})`);
    return { at, head, good };
  }
  /** Merges exactly the commit that was looked at. GitHub refuses if there is a newer one. */
  const putIn = ({ at, head }, number) => api(`${at}/pulls/${number}/merge`, { method: "PUT", body: { sha: head, merge_method: "merge" } }).merged || no("GitHub didn't merge it");

  return { api, look, together, agreed, green, putIn };
};
Object.assign(module.exports, { No, no, api, pages, READY });
