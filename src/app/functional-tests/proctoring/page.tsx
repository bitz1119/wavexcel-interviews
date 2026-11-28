import { notFound } from "next/navigation";

import { ProctoringHarness } from "./proctoring-harness";

/** Test/demo page for on-device AI proctoring. Only served with ENABLE_FUNCTIONAL_TEST_PAGES=1. */
export default function ProctoringFunctionalPage() {
  if (process.env.ENABLE_FUNCTIONAL_TEST_PAGES !== "1") notFound();
  return <ProctoringHarness />;
}
