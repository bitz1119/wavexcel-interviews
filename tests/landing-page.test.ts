import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { demoRequestSchema } from "../src/lib/demo-request";

test("demo request: valid input is accepted and normalised", () => {
  const r = demoRequestSchema.safeParse({
    name: "  Asha Rao ",
    email: "TPO@College.EDU",
    phone: "+91 98765 43210",
    institution: "Example Institute of Technology",
    role: "Placement officer (TPO)",
    studentCount: "200–1,000",
    message: "",
  });
  assert.ok(r.success);
  assert.equal(r.data.name, "Asha Rao");
  assert.equal(r.data.email, "tpo@college.edu");
  assert.equal(r.data.message, undefined, "empty optional text is dropped");
});

test("demo request: friendly messages for missing or bad fields", () => {
  const msg = (body: Record<string, unknown>) => {
    const r = demoRequestSchema.safeParse(body);
    assert.equal(r.success, false);
    return r.error!.issues[0]!.message;
  };
  const ok = { name: "Asha", email: "a@b.co", institution: "EIT" };
  assert.equal(msg({ email: "a@b.co", institution: "EIT" }), "Please enter your name");
  assert.equal(msg({ ...ok, email: "nope" }), "Please enter a valid email");
  assert.equal(msg({ name: "Asha", email: "a@b.co" }), "Please enter your college or institute");
  assert.equal(msg({ ...ok, phone: "call me" }), "Please enter a valid phone number");
  assert.equal(demoRequestSchema.safeParse({ ...ok, role: "Hacker" }).success, false, "role must be one of the options");
  assert.equal(demoRequestSchema.safeParse({ ...ok, website: "http://spam" }).success, false, "honeypot must be empty");
});

test("home page: signed-in users are redirected; header has the requested links", () => {
  const page = readFileSync("src/app/page.tsx", "utf8");
  assert.match(page, /redirect\(\(await isStudentAccount\(userId\)\) \? "\/student" : "\/dashboard"\)/);
  assert.match(page, /<LandingPage \/>/);

  const landing = readFileSync("src/components/landing/landing-page.tsx", "utf8");
  for (const [label, href] of [["Home", "#top"], ["Pricing", "#pricing"], ["Features", "#features"]]) {
    assert.ok(landing.includes(`{ href: "${href}", label: "${label}" }`), `${label} in the nav`);
  }
  assert.match(landing, /href="#demo"[^>]*>\s*Book a demo/);
  assert.match(landing, /<Link href="\/login">Log in<\/Link>/);
  assert.match(landing, /id="pricing"/);
  assert.match(landing, /id="demo"/);
});

test("demo requests table is server-only", () => {
  const sql = readFileSync("supabase/migrations/010_demo_requests.sql", "utf8");
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /revoke all on table demo_requests from anon, authenticated/i);
  assert.doesNotMatch(sql, /create policy/i);
});
