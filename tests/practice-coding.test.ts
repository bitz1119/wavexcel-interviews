import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildAnswerTarget } from "../src/lib/prep/answer-targets";
import { isCodingQuestion, looksLikeCode, starterDraftFor } from "../src/lib/prep/code-answer";

const JAVA_ANSWER = `import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        String[] arr = sc.nextLine().split(" ");
        int target = sc.nextInt();
    }
}`;

test("coding questions get a coding target, not a STAR story", () => {
  const target = buildAnswerTarget(
    "CODING",
    "Given an array of integers and a target, return the indices of two numbers that add up to the target.",
  );
  assert.equal(target.structure, "Coding");
  assert.equal(target.structureLabel, "Coding solution");
  assert.deepEqual(target.signals, ["Approach first", "Correct, readable code", "Time & space complexity"]);
  assert.equal(buildAnswerTarget("OPEN_ENDED", "Write a SQL query to find the second highest salary.").structure, "Coding");
});

test("concept and viva questions get a concept target", () => {
  for (const q of [
    "What is the difference between an array and a linked list? When would you prefer one over the other?",
    "Explain how quicksort works. What is its average and worst-case time complexity?",
    "How does a hash map handle collisions?",
  ]) {
    assert.equal(buildAnswerTarget("OPEN_ENDED", q).structure, "Concept", q);
  }
  // HR questions keep their existing structures.
  assert.notEqual(buildAnswerTarget("OPEN_ENDED", "What is your greatest strength?").structure, "Concept");
  assert.equal(buildAnswerTarget("OPEN_ENDED", "Tell me about a time you led a team.").structure, "STAR");
  assert.equal(buildAnswerTarget("SINGLE_CHOICE", "What is the worst-case time complexity of BST search?").structure, "Choice");
});

test("starter code pre-fills the answer box only for coding questions", () => {
  const starterCode = { language: "python", code: "def two_sum(nums, target):\n    pass\n" };
  assert.equal(starterDraftFor({ type: "CODING", starterCode }), starterCode.code);
  assert.equal(starterDraftFor({ type: "CODING", starterCode: null }), "");
  assert.equal(starterDraftFor({ type: "OPEN_ENDED", starterCode }), "");
  assert.equal(isCodingQuestion({ type: "coding" }), true);
  assert.equal(isCodingQuestion(null), false);
});

test("code answers are detected for monospace display; prose is not", () => {
  assert.equal(looksLikeCode(JAVA_ANSWER), true);
  assert.equal(looksLikeCode("def f(x):\n    if x > 0:\n        return x\n    return -x"), true);
  assert.equal(
    looksLikeCode("An array stores elements contiguously.\nA linked list uses nodes with pointers.\nArrays give O(1) access by index."),
    false,
  );
  assert.equal(looksLikeCode("for loop"), false);
});

test("practice screen uses code mode and never sends hidden test cases to the browser", () => {
  const screen = readFileSync("src/components/prep/practice-session-chat.tsx", "utf8");
  assert.equal(screen.match(/codeMode=\{currentIsCoding\}/g)?.length, 2, "desktop and mobile composers");
  const router = readFileSync("src/server/routers/prep.ts", "utf8");
  assert.match(router, /"starterCode"/);
  assert.doesNotMatch(router, /testCases/);
});
