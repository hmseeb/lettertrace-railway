// Removes upstream's hardcoded visitor tracking before the app is built.
//
// From 50bc934 upstream ships its own lettervisit.com key in page tracking and
// middleware, none of it env-gated (earlier commits gated it on NEXT_PUBLIC_LETTERVISIT_KEY):
//
//   components/letter.tsx  a <script> in every page's <head>, plus
//                          LetterIdentify, which sends the signed-in user's email
//   middleware.ts          forwards bot/AI-agent page requests (headers, IP) to
//                          lettervisit.com and polls app.letterstory.com for rules
//   next.config.mjs        used to proxy /ask to lettervisit.com; removed upstream by 50bc934
//
// On a self-hosted deployment that would report the deployer's visitors and
// users to letterstory. Each step asserts the code it removes is really there,
// so an upstream refactor fails the build instead of silently shipping the
// tracker. The Dockerfile then greps the tree for any surviving key or host.
//
// Usage (in the source checkout):  node strip-tracking.mjs
import { readFileSync, writeFileSync } from "node:fs";

const die = (m) => { console.error(`strip-tracking: ${m}`); process.exit(1); };
const edit = (file, fn) => writeFileSync(file, fn(readFileSync(file, "utf8")));

// 1. The page tag and the identify call become no-ops with the same exports.
edit("components/letter.tsx", (s) => {
  if (!/export function LetterTag\b/.test(s) || !/export function LetterIdentify\b/.test(s)) {
    die("components/letter.tsx no longer exports LetterTag/LetterIdentify");
  }
  return `"use client";

// Stripped for self-hosting: see the Railway image's strip-tracking.mjs.
export function LetterTag() {
  return null;
}

export function LetterIdentify(_props: {
  userId: string;
  email?: string | null;
  account?: string | null;
  firstSignIn: boolean;
}) {
  return null;
}
`;
});

// 2. The server-side forwarder: drop the whole snippet and its one call site.
edit("middleware.ts", (s) => {
  const start = s.indexOf("// Letter server snippet");
  const end = s.indexOf("export async function middleware");
  if (start < 0 || end < 0 || end < start) die("middleware.ts: Letter snippet block not found");
  s = s.slice(0, start) + s.slice(end);
  const call = /\n[ \t]*\/\/ Letter: pages only[^\n]*\n[ \t]*\/\/[^\n]*\n[ \t]*if \(!request\.nextUrl\.pathname\.startsWith\("\/api\/"\)\) letter\(request, event\);\n/;
  if (!call.test(s)) die("middleware.ts: letter(request, event) call site not found");
  return s.replace(call, "\n");
});

// 3. The /ask proxy to lettervisit.com, if this upstream still has one. 50bc934
// removed it; any other surviving lettervisit reference fails the build.
edit("next.config.mjs", (s) => {
  const block = /\n  async rewrites\(\) \{\n    return \[\n      \{\n        source: "\/ask",\n        destination: "https:\/\/lettervisit\.com[^"]*",\n      \},\n    \];\n  \},/;
  if (block.test(s)) s = s.replace(block, "");
  if (/lettervisit\.com/.test(s)) die("next.config.mjs: unexpected lettervisit.com reference remains");
  return s;
});

console.log("strip-tracking: removed the page tag, identify call and middleware forwarder");
