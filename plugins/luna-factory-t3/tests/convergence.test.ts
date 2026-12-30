import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attemptIdentity,
  candidateIdentity,
  decideAdmission,
  decideOutcome,
  type AttemptReceipt,
  type CandidateTask,
  type ConvergenceState,
  type FrozenObjective,
} from "../workflows/lib/convergence.ts";

const subject = "a".repeat(40);
const nextSubject = "b".repeat(40);

const baseObjective: FrozenObjective = {
  id: "task-01",
  generation: 7,
  criterionIds: ["A1", "A2"],
  authorizedWritePaths: ["src/kernel.ts", "src/tests.ts", "src", "src/child/file.ts"],
  maxWaves: 4,
  maxRepairs: 3,
};

function makeState(
  overrides: Partial<Omit<ConvergenceState, "objective">> & {
    objective?: Partial<FrozenObjective>;
  } = {},
): ConvergenceState {
  const objective = { ...baseObjective, ...overrides.objective };
  return {
    objective,
    generation: 7,
    subject,
    evidence: [
      {
        criterionId: "A1",
        generation: 7,
        subject,
        truth: "unknown",
        reason: "missing-proof",
      },
      {
        criterionId: "A2",
        generation: 7,
        subject,
        truth: "unknown",
        reason: "missing-proof",
      },
    ],
    attempts: [],
    obligations: [],
    lastAdmittedWave: 0,
    stopped: false,
    cancelled: false,
    ...overrides,
    objective,
  };
}

function task(overrides: Partial<CandidateTask> = {}): CandidateTask {
  return {
    candidateId: "task-a",
    logicalKey: "prove-A1",
    criterionId: "A1",
    generation: 7,
    subject,
    wave: 1,
    attempt: 1,
    mode: "initial",
    dependsOn: [],
    necessary: true,
    writePaths: ["src/kernel.ts"],
    ...overrides,
  };
}

function attempt(overrides: Partial<AttemptReceipt> = {}): AttemptReceipt {
  return {
    candidateId: "task-a",
    logicalKey: "prove-A1",
    criterionId: "A1",
    generation: 7,
    subject,
    wave: 1,
    attempt: 1,
    status: "verified",
    progress: true,
    writePaths: ["src/kernel.ts"],
    ...overrides,
  };
}

function rejectionReason(
  state: ConvergenceState,
  candidate: CandidateTask,
): string | undefined {
  return decideAdmission(state, [candidate]).rejected[0]?.reason;
}

test("candidate and attempt identities are stable and generation scoped", () => {
  assert.equal(candidateIdentity(7, "task-a"), candidateIdentity(7, "task-a"));
  assert.notEqual(candidateIdentity(7, "task-a"), candidateIdentity(8, "task-a"));
  assert.notEqual(
    attemptIdentity(7, "task-a", 1),
    attemptIdentity(7, "task-a", 2),
  );
  assert.notEqual(
    attemptIdentity(7, "task-a", 1),
    attemptIdentity(8, "task-a", 1),
  );
});

test("only proof for every criterion at the exact generation and Git subject converges", () => {
  const evidence = ["A1", "A2"].map((criterionId) => ({
    criterionId,
    generation: 7,
    subject,
    truth: "true" as const,
    proof: "verified against exact subject",
  }));
  assert.equal(decideOutcome(makeState({ evidence })).disposition, "converged");

  const stale = makeState({
    subject: nextSubject,
    evidence: evidence.map((item) => ({ ...item, subject })),
  });
  const outcome = decideOutcome(stale);
  assert.equal(outcome.disposition, "quiescent");
  assert.equal(outcome.criteria[0].truth, "unknown");
  assert.equal(outcome.criteria[0].reason, "stale-subject");
  assert.deepEqual(outcome.remainingObligations, ["A1", "A2"]);
});

test("an unknown current-generation writer keeps exact proof unconverged", () => {
  const evidence = ["A1", "A2"].map((criterionId) => ({
    criterionId,
    generation: 7,
    subject,
    truth: "true" as const,
    proof: "verified against exact subject",
  }));
  const unknownWriter = attempt({
    candidateId: "writer",
    logicalKey: "write-A1",
    status: "unknown",
    reason: "unknown",
    writePaths: ["src/kernel.ts"],
  });
  const unresolved = decideOutcome(makeState({ evidence, attempts: [unknownWriter] }));
  const cessationObligation = "writer-cessation:" + attemptIdentity(7, "writer", 1);

  assert.equal(unresolved.disposition, "infrastructure-unknown");
  assert.equal(unresolved.reason, "infrastructure-unknown");
  assert.deepEqual(unresolved.remainingObligations, [cessationObligation]);

  const unrelatedReceipt = attempt({
    candidateId: "other-writer",
    logicalKey: "write-A2",
    criterionId: "A2",
    status: "verified",
    writePaths: ["src/tests.ts"],
  });
  const stillUnresolved = decideOutcome(
    makeState({ evidence, attempts: [unknownWriter, unrelatedReceipt] }),
  );
  assert.equal(stillUnresolved.disposition, "infrastructure-unknown");
  assert.deepEqual(stillUnresolved.remainingObligations, [cessationObligation]);

  const verifiedWriter = attempt({
    candidateId: "writer",
    logicalKey: "write-A1",
    status: "verified",
    writePaths: ["src/kernel.ts"],
  });
  assert.equal(
    decideOutcome(makeState({ evidence, attempts: [verifiedWriter] })).disposition,
    "converged",
  );
  assert.equal(
    decideOutcome(
      makeState({
        evidence,
        attempts: [attempt({ generation: 6, status: "unknown", reason: "unknown" })],
      }),
    ).disposition,
    "converged",
  );
});

test("a necessary task for a current unproved criterion is admitted", () => {
  const decision = decideAdmission(makeState(), [task()]);
  assert.deepEqual(decision.admitted.map((item) => item.candidateId), ["task-a"]);
  assert.deepEqual(decision.rejected, []);

  const proven = makeState({
    evidence: [
      {
        criterionId: "A1",
        generation: 7,
        subject,
        truth: "true",
        proof: "checked",
      },
    ],
  });
  assert.equal(rejectionReason(proven, task()), "criterion-already-proven");
  assert.equal(rejectionReason(makeState(), task({ necessary: false })), "unnecessary");
});

test("a dependent second wave needs a verified dependency for the current subject", () => {
  const state = makeState({
    lastAdmittedWave: 1,
    attempts: [attempt({ candidateId: "setup", logicalKey: "setup", criterionId: "A1" })],
  });
  const dependent = task({
    candidateId: "second-wave",
    logicalKey: "second-wave-work",
    criterionId: "A2",
    wave: 2,
    dependsOn: ["setup"],
  });
  assert.equal(decideAdmission(state, [dependent]).admitted.length, 1);

  for (const [status, expected] of [
    ["failed", "dependency-failed"],
    ["unknown", "dependency-unknown"],
    ["cancelled", "dependency-cancelled"],
  ] as const) {
    const blocked = makeState({
      lastAdmittedWave: 1,
      attempts: [
        attempt({
          candidateId: "setup",
          logicalKey: "setup",
          criterionId: "A1",
          status,
          progress: false,
          reason: status === "failed" ? "semantic-failure" : "unknown",
        }),
      ],
    });
    assert.equal(rejectionReason(blocked, dependent), expected);
  }
});

test("missing, pending, or stale dependencies do not admit a second wave", () => {
  const dependent = task({
    candidateId: "second-wave",
    logicalKey: "second-wave-work",
    criterionId: "A2",
    wave: 2,
    dependsOn: ["setup"],
  });
  assert.equal(
    rejectionReason(makeState({ lastAdmittedWave: 1 }), dependent),
    "dependency-unverified",
  );
  assert.equal(
    rejectionReason(
      makeState({
        lastAdmittedWave: 1,
        attempts: [
          attempt({
            candidateId: "setup",
            logicalKey: "setup",
            criterionId: "A1",
            status: "running",
            progress: false,
          }),
        ],
      }),
      dependent,
    ),
    "prior-wave-active",
  );
  assert.equal(
    rejectionReason(
      makeState({
        lastAdmittedWave: 1,
        attempts: [
          attempt({
            candidateId: "setup",
            logicalKey: "setup",
            criterionId: "A1",
            subject: nextSubject,
          }),
        ],
      }),
      dependent,
    ),
    "dependency-stale",
  );
});

test("stop and cancellation bar dispatch even when a task is otherwise ready", () => {
  assert.equal(rejectionReason(makeState({ stopped: true }), task()), "stopped");
  assert.equal(rejectionReason(makeState({ cancelled: true }), task()), "cancelled");

  const proven = [
    {
      criterionId: "A1",
      generation: 7,
      subject,
      truth: "true" as const,
      proof: "proof",
    },
    {
      criterionId: "A2",
      generation: 7,
      subject,
      truth: "true" as const,
      proof: "proof",
    },
  ];
  assert.equal(
    decideOutcome(makeState({ evidence: proven, cancelled: true })).disposition,
    "cancelled",
  );
});

test("write paths must be literal and explicitly authorized", () => {
  assert.equal(
    rejectionReason(makeState(), task({ writePaths: ["src/other.ts"] })),
    "unauthorized-write-path",
  );
  for (const path of [
    "../outside.ts",
    "/absolute.ts",
    "src//file.ts",
    ".git/config",
    "src/*.ts",
  ]) {
    assert.equal(rejectionReason(makeState(), task({ writePaths: [path] })), "invalid-write-path");
  }
});

test("overlapping write paths reject every conflicting task in the wave", () => {
  const decision = decideAdmission(makeState(), [
    task({ candidateId: "parent", logicalKey: "parent", writePaths: ["src"] }),
    task({
      candidateId: "child",
      logicalKey: "child",
      criterionId: "A2",
      writePaths: ["src/child/file.ts"],
    }),
  ]);
  assert.deepEqual(decision.admitted, []);
  assert.deepEqual(
    decision.rejected.map((item) => item.reason),
    ["overlapping-write-paths", "overlapping-write-paths"],
  );
  assert.equal(
    rejectionReason(makeState(), task({ writePaths: ["src", "src/child/file.ts"] })),
    "overlapping-write-paths",
  );
});

test("unknown prior writers block only admissions with overlapping write paths", () => {
  const state = makeState({
    objective: { authorizedWritePaths: ["shared.txt", "independent.txt"] },
    attempts: [
      attempt({
        candidateId: "prior",
        logicalKey: "prior-A",
        status: "unknown",
        reason: "unknown",
        writePaths: ["shared.txt"],
      }),
    ],
    lastAdmittedWave: 1,
  });

  assert.equal(
    rejectionReason(
      state,
      task({
        candidateId: "next",
        logicalKey: "next-B",
        criterionId: "A2",
        wave: 2,
        writePaths: ["shared.txt"],
      }),
    ),
    "overlapping-write-paths",
  );
  assert.equal(
    decideAdmission(state, [
      task({
        candidateId: "independent",
        logicalKey: "independent-B",
        criterionId: "A2",
        wave: 2,
        writePaths: ["independent.txt"],
      }),
    ]).admitted.length,
    1,
  );
});

test("duplicate logical work cannot be dispatched under another candidate identity", () => {
  const duplicate = decideAdmission(makeState(), [
    task({ candidateId: "first" }),
    task({ candidateId: "second" }),
  ]);
  assert.deepEqual(duplicate.admitted, []);
  assert.deepEqual(duplicate.rejected.map((item) => item.reason), [
    "duplicate-work",
    "duplicate-work",
  ]);

  assert.equal(
    rejectionReason(
      makeState({
        attempts: [attempt({ status: "failed", progress: false, reason: "semantic-failure" })],
      }),
      task(),
    ),
    "attempt-order",
  );
});

test("wave and repair budgets block dispatch and report exhaustion", () => {
  assert.equal(
    rejectionReason(
      makeState({ lastAdmittedWave: 2, objective: { maxWaves: 2 } }),
      task({ wave: 3 }),
    ),
    "wave-budget-exhausted",
  );
  const exhausted = makeState({
    lastAdmittedWave: 2,
    objective: { maxWaves: 2 },
  });
  assert.equal(decideOutcome(exhausted).disposition, "exhausted");

  assert.equal(
    rejectionReason(
      makeState(),
      task({ mode: "repair", attempt: 5, wave: 1 }),
    ),
    "repair-budget-exhausted",
  );
});

test("two unchanged failed attempts require diagnosis and a materially different replan", () => {
  const history = [
    attempt({
      attempt: 1,
      status: "failed",
      progress: false,
      reason: "semantic-failure",
      approach: "first",
    }),
    attempt({
      attempt: 2,
      wave: 2,
      status: "failed",
      progress: false,
      reason: "semantic-failure",
      approach: "second",
    }),
  ];
  const state = makeState({ attempts: history, lastAdmittedWave: 2 });
  const repair = task({
    mode: "repair",
    attempt: 3,
    wave: 3,
    writePaths: ["src/kernel.ts"],
  });
  assert.equal(rejectionReason(state, repair), "plateau-diagnosis-required");

  const diagnosed = {
    ...repair,
    replan: true,
    diagnosis: "previous approach repeated the same failing assumption",
    approach: "replace the assumption with a direct invariant check",
  };
  assert.equal(decideAdmission(state, [diagnosed]).admitted.length, 1);
  assert.equal(
    rejectionReason(state, { ...diagnosed, approach: "second" }),
    "plateau-approach-not-distinct",
  );

  const failedReplan = makeState({
    attempts: [
      ...history,
      attempt({
        attempt: 3,
        wave: 3,
        status: "failed",
        progress: false,
        reason: "semantic-failure",
        replan: true,
        approach: diagnosed.approach,
      }),
    ],
    lastAdmittedWave: 3,
  });
  assert.equal(
    rejectionReason(failedReplan, {
      ...diagnosed,
      attempt: 4,
      wave: 4,
      approach: "third approach",
    }),
    "plateau-replan-exhausted",
  );
});

test("missing evidence and obligations remain quiescent, never converged", () => {
  const outcome = decideOutcome(
    makeState({
      evidence: [],
      obligations: ["independent acceptance evidence"],
    }),
  );
  assert.equal(outcome.disposition, "quiescent");
  assert.equal(outcome.reason, "unresolved-obligations");
  assert.deepEqual(outcome.remainingObligations, [
    "A1",
    "A2",
    "independent acceptance evidence",
  ]);
});

test("terminal outcomes distinguish semantic, infrastructure, and authority blockers", () => {
  const semantic = decideOutcome(
    makeState({
      evidence: [
        {
          criterionId: "A1",
          generation: 7,
          subject,
          truth: "false",
          reason: "semantic-failure",
        },
      ],
    }),
  );
  assert.equal(semantic.disposition, "semantic-failure");

  const infrastructure = decideOutcome(
    makeState({
      evidence: [
        {
          criterionId: "A1",
          generation: 7,
          subject,
          truth: "unknown",
          reason: "infrastructure",
        },
      ],
    }),
  );
  assert.equal(infrastructure.disposition, "infrastructure-unknown");

  const authorityState = makeState({
    evidence: [
      {
        criterionId: "A1",
        generation: 7,
        subject,
        truth: "false",
        reason: "authority",
      },
    ],
  });
  const authority = decideOutcome(authorityState);
  assert.equal(authority.disposition, "authority-blocked");
  assert.equal(rejectionReason(authorityState, task()), "authority-blocked");
});

test("invalid or stale subject cannot establish convergence or admit work", () => {
  const invalid = "a";
  const evidence = ["A1", "A2"].map((criterionId) => ({
    criterionId,
    generation: 7,
    subject: invalid,
    truth: "true" as const,
    proof: "proof",
  }));
  const state = makeState({ subject: invalid, evidence });
  assert.notEqual(decideOutcome(state).disposition, "converged");
  assert.equal(rejectionReason(state, task({ subject: invalid })), "invalid-context");

  assert.notEqual(
    decideOutcome(makeState({ objective: { criterionIds: [] }, evidence: [] })).disposition,
    "converged",
  );
});

test("conflicting evidence blocks convergence as infrastructure-unknown and strict literal path checks reject malformed paths", () => {
  const conflicting = decideOutcome(makeState({
    evidence: [
      { criterionId: "A1", generation: 7, subject, truth: "true", proof: "first" },
      { criterionId: "A1", generation: 7, subject, truth: "true", proof: "second" },
      { criterionId: "A2", generation: 7, subject, truth: "true", proof: "ok" },
    ],
  }));
  assert.equal(conflicting.disposition, "infrastructure-unknown");
  assert.equal(conflicting.criteria[0].reason, "conflicting-evidence");
  assert.deepEqual(conflicting.remainingObligations, ["A1"]);

  for (const malformed of ["bad\ud800.ts", "a".repeat(1025), "a\x00b.ts"]) {
    assert.equal(rejectionReason(makeState(), task({ writePaths: [malformed] })), "invalid-write-path");
  }
});

test("candidate-mode repair, criterion switch escalation, and unknown-check abstention flow cleanly through the reducer", () => {
  const candidateObjective: FrozenObjective = {
    id: "cand-1",
    generation: 1,
    criterionIds: ["A1", "A2"],
    authorizedWritePaths: ["src/kernel.ts", "src/tests.ts"],
    maxWaves: 3,
    maxRepairs: 2,
  };
  const sha1 = "1".repeat(40);
  const sha2 = "2".repeat(40);
  const sha3 = "3".repeat(40);

  // Wave 1: deterministic checks fail on sha1 -> repair for A1 admitted on wave 2.
  const wave1Attempt: AttemptReceipt = {
    candidateId: "candidate-A1",
    logicalKey: "cand-1:A1",
    criterionId: "A1",
    generation: 1,
    subject: sha1,
    wave: 1,
    attempt: 1,
    status: "failed",
    progress: true,
    reason: "semantic-failure",
    approach: "codex/gpt-6-luna/medium:initial",
    writePaths: candidateObjective.authorizedWritePaths,
  };
  const wave1State: ConvergenceState = {
    objective: candidateObjective,
    generation: 1,
    subject: sha1,
    evidence: [
      { criterionId: "A1", generation: 1, subject: sha1, truth: "false", reason: "semantic-failure" },
      { criterionId: "A2", generation: 1, subject: sha1, truth: "false", reason: "semantic-failure" },
    ],
    attempts: [wave1Attempt],
    obligations: [],
    lastAdmittedWave: 1,
    stopped: false,
    cancelled: false,
  };
  const repairA1: CandidateTask = {
    candidateId: "candidate-A1",
    logicalKey: "cand-1:A1",
    criterionId: "A1",
    generation: 1,
    subject: sha1,
    wave: 2,
    attempt: 2,
    mode: "repair",
    dependsOn: [],
    necessary: true,
    writePaths: candidateObjective.authorizedWritePaths,
    approach: "codex/gpt-6-luna/high:repair-1",
  };
  const adm1 = decideAdmission(wave1State, [repairA1]);
  assert.equal(adm1.admitted.length, 1);
  assert.equal(decideOutcome(wave1State, adm1).disposition, "in-progress");

  // Wave 2: repair fixes A1, semantic review fails A2 -> A2 task admitted on wave 3.
  const wave2Attempt: AttemptReceipt = {
    ...wave1Attempt,
    subject: sha2,
    wave: 2,
    attempt: 2,
    status: "verified",
    reason: undefined,
    approach: repairA1.approach,
  };
  const wave2State: ConvergenceState = {
    objective: candidateObjective,
    generation: 1,
    subject: sha2,
    evidence: [
      { criterionId: "A1", generation: 1, subject: sha2, truth: "true", proof: "check-digest-2" },
      { criterionId: "A2", generation: 1, subject: sha2, truth: "false", reason: "semantic-failure" },
    ],
    attempts: [wave1Attempt, wave2Attempt],
    obligations: [],
    lastAdmittedWave: 2,
    stopped: false,
    cancelled: false,
  };
  const repairA2: CandidateTask = {
    candidateId: "candidate-A2",
    logicalKey: "cand-1:A2",
    criterionId: "A2",
    generation: 1,
    subject: sha2,
    wave: 3,
    attempt: 1,
    mode: "initial",
    dependsOn: [],
    necessary: true,
    writePaths: candidateObjective.authorizedWritePaths,
    approach: "anthropic/claude/high:repair-2",
  };
  const adm2 = decideAdmission(wave2State, [repairA2]);
  assert.equal(adm2.admitted.length, 1);
  assert.equal(decideOutcome(wave2State, adm2).disposition, "in-progress");

  // Wave 3: both criteria proven -> converges even at maxWaves.
  const converged = decideOutcome({
    objective: candidateObjective,
    generation: 1,
    subject: sha3,
    evidence: [
      { criterionId: "A1", generation: 1, subject: sha3, truth: "true", proof: "check-digest-3" },
      { criterionId: "A2", generation: 1, subject: sha3, truth: "true", proof: "semantic-digest-3" },
    ],
    attempts: [
      wave1Attempt,
      wave2Attempt,
      { ...repairA2, subject: sha3, status: "verified", progress: true },
    ],
    obligations: [],
    lastAdmittedWave: 3,
    stopped: false,
    cancelled: false,
  });
  assert.equal(converged.disposition, "converged");
  assert.deepEqual(converged.remainingObligations, []);

  // Dirty worktree / unknown check -> infrastructure-unknown abstention, never converged.
  const unknownCheck = decideOutcome({
    objective: candidateObjective,
    generation: 1,
    subject: sha3,
    evidence: [],
    attempts: [{ ...wave1Attempt, subject: sha3, status: "unknown", progress: false, reason: "infrastructure" }],
    obligations: [],
    lastAdmittedWave: 1,
    stopped: false,
    cancelled: false,
  });
  assert.equal(unknownCheck.disposition, "infrastructure-unknown");
  assert.ok(unknownCheck.remainingObligations.some((o) => o.startsWith("writer-cessation:")));
});
