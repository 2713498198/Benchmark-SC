---
version: 1
slug: "src-main-resources-static-js-vue-offlinepage-js"
primary_target: "src/main/resources/static/js/vue/OfflinePage.js"
related_targets: ["src/main/resources/static/js/vue/DownloadPage.js","src/main/resources/static/js/app.js","src/main/java/com/cryptobench/benchmark/offline"]
---

# Offline evaluation

## Scope

Primary target: `src/main/resources/static/js/vue/OfflinePage.js`
Related targets: `src/main/resources/static/js/vue/DownloadPage.js`, `src/main/resources/static/js/app.js`,
`src/main/java/com/cryptobench/benchmark/offline/**`

Visitor mode: Operate

Audience: Researchers and Agent developers running a private local benchmark on their own Windows machine.

Job: Check the local Docker environment, configure a containerized Agent, start the existing offline Runner,
watch real progress, cancel safely, and open the locally generated report.

Constraints: No remote upload; no fabricated execution state; one active local run; standard keyboard and form
controls; status remains understandable without colour; the existing CryptoBench blue research-platform
language remains the visual authority.

## Direction contract

THESIS: Make the local benchmark a single operating desk where environment health, Agent configuration, live
execution, and the latest local report share one continuous surface; refuse the generic "download some files,
read a CLI command" handoff.

OWN-WORLD: Existing CryptoBench cool-white ground, blue action colour, fine blue-grey borders, compact sans
typography, restrained cards, and a diagnostic status strip. State colour is limited to health, progress,
warning, and completion.

STORY: A first-time user immediately sees whether Docker, the Runner, the tasks, and the judge image are ready,
understands that nothing leaves this computer, prepares a valid Agent configuration, starts a small real run, and
follows its logs until the local report is available.

FIRST VIEWPORT: A compact page heading and local-only assurance line sit above a two-column workbench. The left
two-thirds shows a four-item environment checklist and the run form. The right third is a sticky run monitor with
one primary action, current stage, elapsed time, and a terminal-like log panel. The primary action is visually
dominant but disabled with a specific reason when prerequisites fail.

SIGNATURE: The environment checklist physically becomes the run-stage rail after launch, preserving each check
while adding task progress and completion, so setup and execution read as one continuous instrument.

FORM: Established-world extension; operational workbench ordered second among the grounded structures, after a
command-first flow and before a report-led dashboard. seed: 1ac4b87be9b0a4a1

UNRESOLVED: A future packaged desktop installer may remove the local website requirement. The current surface
uses the running local Spring Boot service to launch the checked-in Runner source.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
