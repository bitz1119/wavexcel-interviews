import { notFound } from "next/navigation";

import { CodeRunnerFunctionalHarness } from "./code-runner-functional-harness";

export default function CodeRunnerFunctionalPage() {
  if (process.env.ENABLE_FUNCTIONAL_TEST_PAGES !== "1") {
    notFound();
  }

  return <CodeRunnerFunctionalHarness />;
}
