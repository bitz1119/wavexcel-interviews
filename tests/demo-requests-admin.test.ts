import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { demoRequestsCsv, whatsappNumber } from "../src/components/admin/demo-requests-view";
import { isPlatformAdmin, platformAdminEmails } from "../src/lib/platform-admin";
import type { DemoRequestRow } from "../src/server/routers/admin";

test("platform admins come only from ADMIN_EMAILS, case-insensitively", () => {
  const env = { ADMIN_EMAILS: " Owner@Example.com , ops@example.com,," };
  assert.deepEqual([...platformAdminEmails(env)], ["owner@example.com", "ops@example.com"]);
  assert.equal(isPlatformAdmin("OWNER@example.com", env), true);
  assert.equal(isPlatformAdmin("someone@example.com", env), false);
  assert.equal(isPlatformAdmin(null, env), false);
  assert.equal(isPlatformAdmin("owner@example.com", {}), false, "nobody is admin when unset");
});

test("WhatsApp links get a country code for bare Indian mobiles", () => {
  assert.equal(whatsappNumber("98765 43210"), "919876543210");
  assert.equal(whatsappNumber("+91 98765-43210"), "919876543210");
  assert.equal(whatsappNumber("+44 20 7946 0958"), "442079460958");
  assert.equal(whatsappNumber("12345"), null);
  assert.equal(whatsappNumber(null), null);
});

test("CSV export quotes fields and neutralises spreadsheet formulas", () => {
  const row: DemoRequestRow = {
    id: "1",
    name: '=HYPERLINK("http://evil")',
    email: "a@b.co",
    phone: "+91 98765 43210",
    institution: 'Asha "AIT", Pune',
    role: null,
    student_count: "200–1,000",
    message: "Line one\nLine two",
    status: "demo_done",
    notes: null,
    createdAt: "2026-12-05T10:00:00.000Z",
    updatedAt: "2026-12-05T10:00:00.000Z",
  };
  const csv = demoRequestsCsv([row]);
  const [header, line] = csv.split("\r\n");
  assert.match(header!, /^"Received","Name","Email"/);
  assert.ok(line!.includes(`"'=HYPERLINK(""http://evil"")"`), "formula prefixed with ' and quotes doubled");
  assert.ok(line!.includes(`"'+91 98765 43210"`), "a leading + is neutralised too");
  assert.ok(line!.includes(`"Asha ""AIT"", Pune"`));
  assert.ok(line!.includes(`"Demo done"`), "status uses its label");
});

test("demo requests are gated to platform admins on the server", () => {
  const router = readFileSync("src/server/routers/admin.ts", "utf8");
  assert.match(router, /if \(!isPlatformAdmin\(email\)\) throw new TRPCError\(\{ code: "NOT_FOUND" \}\)/);
  assert.match(router, /list: adminProcedure/);
  assert.match(router, /update: adminProcedure/);
  const page = readFileSync("src/app/(dashboard)/admin/demo-requests/page.tsx", "utf8");
  assert.match(page, /if \(!isPlatformAdmin\(user\?\.email\)\) notFound\(\)/);
  const sql = readFileSync("supabase/migrations/011_demo_request_status.sql", "utf8");
  assert.match(sql, /check \(status in \('new', 'contacted', 'demo_done', 'won', 'lost'\)\)/);
});

test("the admin breadcrumb has a page: admins go to demo requests, others get 404", () => {
  const index = readFileSync("src/app/(dashboard)/admin/page.tsx", "utf8");
  assert.match(index, /if \(!isPlatformAdmin\(user\?\.email\)\) notFound\(\)/);
  assert.match(index, /redirect\("\/admin\/demo-requests"\)/);
  const header = readFileSync("src/components/layout/header.tsx", "utf8");
  assert.match(header, /admin: t\("header\.admin"\)/);
  assert.match(header, /"demo-requests": t\("sidebar\.demoRequests"\)/);
});
