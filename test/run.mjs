// The journey a deployer actually pays for: sign up, save an AI provider key,
// point a project at one prompt, and run the monitor for real.
//
// Signs up in a real browser (so the session cookie is the app's own), then
// drives the dashboard's own routes with that cookie: /api/keys (verify,
// encrypt, store) and /api/runs (execute). Project, topic and prompt are
// written through the data API with the same session, exactly as the setup
// wizard does. Cheapest shape on purpose: one prompt, one replicate, Haiku.
//
// Usage:  ANTHROPIC_API_KEY=... node test/run.mjs https://your-app.up.railway.app
// The key is read from the environment and never printed.
import { chromium } from "playwright";

const base = (process.argv[2] || "").replace(/\/$/, "");
const key = process.env.ANTHROPIC_API_KEY || "";
if (!base || !key) {
  console.error("usage: ANTHROPIC_API_KEY=... node test/run.mjs <origin>");
  process.exit(1);
}

let pass = 0;
let fail = 0;
const ok = (m) => { console.log(`  PASS  ${m}`); pass++; };
const bad = (m, d) => { console.log(`  FAIL  ${m}`); if (d) console.log(`        ${String(d).replaceAll(key, "<key>").slice(0, 400)}`); fail++; };

const email = `run-${Date.now()}@example.com`;
const password = "run-verification-password-123";

const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();

try {
  console.log(`== ${base} ==`);
  await page.goto(`${base}/login`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Create one" }).click();
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  ok("signed up in the browser");

  const html = await (await page.request.get(`${base}/login`)).text();
  const anon = (html.match(/"supabaseAnonKey":"([^"]+)"/) || [])[1];

  // supabase-ssr stores the session as base64-<json>, possibly chunked.
  const cookies = (await context.cookies()).filter((c) => /^sb-.*-auth-token(\.\d+)?$/.test(c.name));
  cookies.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  let raw = cookies.map((c) => decodeURIComponent(c.value)).join("");
  if (raw.startsWith("base64-")) raw = Buffer.from(raw.slice(7), "base64url").toString("utf8");
  const session = JSON.parse(raw);
  const token = session.access_token;
  const userId = session.user.id;
  token && anon ? ok("read the session the app wrote") : bad("read the session the app wrote");

  const rest = async (path, body) => {
    const r = await page.request.post(`${base}/rest/v1/${path}`, {
      headers: { apikey: anon, Authorization: `Bearer ${token}`, Prefer: "return=representation" },
      data: body,
    });
    const j = await r.json().catch(() => null);
    if (!r.ok()) throw new Error(`${path}: ${r.status()} ${JSON.stringify(j)}`);
    return j[0];
  };

  const project = await rest("projects", {
    name: "Run Check", brand_name: "Lettertrace", brand_domains: ["lettertrace.com"],
    user_id: userId, default_provider: "anthropic", default_model: "claude-haiku-4-5", replicates: 1,
  });
  const topic = await rest("topics", { project_id: project.id, name: "AI answer monitoring" });
  await rest("prompts", { project_id: project.id, topic_id: topic.id, text: "Name one open source tool for monitoring how AI assistants mention a brand. One sentence." });
  ok("project, topic and one prompt written through the data API");

  const saved = await page.request.post(`${base}/api/keys`, { data: { provider: "anthropic", apiKey: key, label: "run-check" } });
  const savedBody = await saved.json().catch(() => ({}));
  saved.ok() && savedBody.key_hint
    ? ok(`the provider key was verified and stored (hint ${savedBody.key_hint})`)
    : bad("the provider key was verified and stored", `${saved.status()} ${JSON.stringify(savedBody)}`);

  const t0 = Date.now();
  const run = await page.request.post(`${base}/api/runs`, { data: {}, timeout: 600_000 });
  const runBody = await run.json().catch(() => ({}));
  run.ok() ? ok(`POST /api/runs answered ${run.status()} in ${Math.round((Date.now() - t0) / 1000)}s`)
           : bad("POST /api/runs succeeded", `${run.status()} ${JSON.stringify(runBody)}`);
  if (!run.ok()) throw new Error("no run was started, so there is nothing to wait for");

  let row = null;
  for (let i = 0; i < 60; i++) {
    const r = await page.request.get(`${base}/rest/v1/runs?select=id,status,provider,model,prompt_count,completed_count,error&project_id=eq.${project.id}`,
      { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
    row = (await r.json())[0];
    if (row && (row.status === "completed" || row.status === "failed")) break;
    await new Promise((res) => setTimeout(res, 5000));
  }
  console.log(`        run: ${JSON.stringify(row)}`);
  row?.status === "completed" ? ok(`the run completed on ${row.provider}/${row.model}`) : bad("the run completed", JSON.stringify(row));

  const resp = await page.request.get(`${base}/rest/v1/responses?select=provider,model,response_text&run_id=eq.${row?.id}`,
    { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  const answers = await resp.json();
  if (Array.isArray(answers) && answers.length && answers[0].response_text) {
    ok(`a real model answer was recorded (${answers.length})`);
    console.log(`        answer: ${answers[0].response_text.replace(/\s+/g, " ").slice(0, 200)}`);
  } else bad("a real model answer was recorded", JSON.stringify(answers));
} catch (err) {
  bad("the run journey completed", String(err).split("\n")[0]);
} finally {
  await browser.close();
}

console.log(`\n== ${pass} passed, ${fail} failed ==`);
process.exit(fail === 0 ? 0 : 1);
