import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEPARTMENTS,
  SUBJECTS,
  buildSubjectInterview,
} from "../src/lib/subject-catalog";

describe("SUBJECTS catalog", () => {
  it("uses unique subject ids", () => {
    const ids = SUBJECTS.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it("assigns every subject to a known department with questions and criteria", () => {
    const deptIds = new Set(DEPARTMENTS.map((d) => d.id));
    for (const s of SUBJECTS) {
      assert.ok(deptIds.has(s.department), s.id);
      assert.ok(s.questions.length >= 4, `${s.id} needs at least 4 questions`);
      assert.ok(s.criteria.length > 0, s.id);
    }
  });

  it("gives every department at least one subject", () => {
    for (const d of DEPARTMENTS) {
      assert.ok(SUBJECTS.some((s) => s.department === d.id), d.id);
    }
  });

  it("provides options for choice questions", () => {
    for (const s of SUBJECTS) {
      for (const q of s.questions) {
        if (q.type === "SINGLE_CHOICE" || q.type === "MULTIPLE_CHOICE") {
          assert.ok(Array.isArray(q.options) && q.options.length > 1, `${s.id}: ${q.text}`);
        }
      }
    }
  });
});

describe("buildSubjectInterview", () => {
  it("combines subjects with sequential question order", () => {
    const tpl = buildSubjectInterview({ subjectIds: ["dbms", "os"], level: 2, questionsPerSubject: 3 });
    assert.equal(tpl.questions.length, 6);
    assert.deepEqual(tpl.questions.map((q) => q.order), [0, 1, 2, 3, 4, 5]);
    assert.match(tpl.objective, /Database Management Systems/);
    assert.match(tpl.objective, /Operating Systems/);
    assert.ok(tpl.timeLimitMinutes && tpl.timeLimitMinutes >= 10);
  });

  it("prefers questions at the requested level", () => {
    const foundation = buildSubjectInterview({ subjectIds: ["dsa"], level: 1, questionsPerSubject: 3 });
    const advanced = buildSubjectInterview({ subjectIds: ["dsa"], level: 3, questionsPerSubject: 2 });
    assert.notDeepEqual(
      foundation.questions.map((q) => q.text),
      advanced.questions.map((q) => q.text),
    );
    assert.equal(foundation.followUpDepth, "LIGHT");
    assert.equal(advanced.followUpDepth, "DEEP");
  });

  it("caps at the subject's question pool and dedupes criteria", () => {
    const tpl = buildSubjectInterview({ subjectIds: ["hr-interview", "behavioral"], level: 2, questionsPerSubject: 10 });
    const names = tpl.assessmentCriteria.map((c) => c.name);
    assert.equal(new Set(names).size, names.length);
    assert.ok(tpl.questions.length <= 10);
  });

  it("uses a custom title when given and rejects empty selections", () => {
    const tpl = buildSubjectInterview({ subjectIds: ["ml"], level: 2, questionsPerSubject: 2, title: "  CSE Batch 2026  " });
    assert.equal(tpl.title, "CSE Batch 2026");
    assert.throws(() => buildSubjectInterview({ subjectIds: ["nope"], level: 2, questionsPerSubject: 2 }));
  });
});
