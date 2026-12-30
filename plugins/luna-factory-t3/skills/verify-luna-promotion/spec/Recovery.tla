---------------------------- MODULE Recovery ----------------------------
VARIABLES readers, turn, calls, decision, current, publication, ack
vars == <<readers, turn, calls, decision, current, publication, ack>>
Workers == {"A", "B"}
Increment(x) == IF x = 0 THEN 1 ELSE 2
Init ==
    /\ readers = {}
    /\ turn = "missing"
    /\ calls = 0
    /\ decision = "open"
    /\ current = TRUE
    /\ publication = 0
    /\ ack = FALSE
Observe ==
    \E i \in Workers \ readers :
        /\ turn = "missing" /\ current
        /\ readers' = readers \cup {i}
        /\ UNCHANGED <<turn, calls, decision, current, publication, ack>>
Reserve ==
    \E i \in readers :
        /\ current /\ turn = "missing"
        /\ calls' = Increment(calls)
        /\ turn' = "pending" /\ readers' = readers \ {i}
        /\ UNCHANGED <<decision, current, publication, ack>>
Complete ==
    /\ turn = "pending"
    /\ turn' \in {"failed", "pass"}
    /\ UNCHANGED <<readers, calls, decision, current, publication, ack>>
Checkpoint ==
    /\ decision = "open" /\ turn \in {"failed", "pass"}
    /\ decision' = IF turn = "pass" THEN "accepted" ELSE "blocked"
    /\ UNCHANGED <<readers, turn, calls, current, publication, ack>>
LateWorker ==
    /\ decision = "blocked" /\ turn = "failed"
    /\ turn' = "pass"
    /\ UNCHANGED <<readers, calls, decision, current, publication, ack>>
Replace ==
    /\ current /\ publication = 0
    /\ current' = FALSE
    /\ UNCHANGED <<readers, turn, calls, decision, publication, ack>>
Publish ==
    \E i \in Workers :
        /\ turn = "pass" /\ decision = "accepted"
        /\ current /\ publication = 0
        /\ publication' = Increment(publication)
        /\ UNCHANGED <<readers, turn, calls, decision, current, ack>>
Acknowledge ==
    /\ publication # 0 /\ ~ack
    /\ ack' = TRUE
    /\ UNCHANGED <<readers, turn, calls, decision, current, publication>>
Crash ==
    /\ readers # {}
    /\ readers' = {}
    /\ UNCHANGED <<turn, calls, decision, current, publication, ack>>
Quiet ==
    /\ (~current \/ turn = "pending" \/ decision = "blocked" \/ ack)
    /\ UNCHANGED vars
Next == Observe \/ Reserve \/ Complete \/ Checkpoint \/ LateWorker \/ Replace \/ Publish \/ Acknowledge \/ Crash \/ Quiet
OneReview == calls # 2
OnePublication == publication # 2
CurrentPin == publication = 0 \/ current
IndependentEvidence == publication = 0 \/ (turn = "pass" /\ decision = "accepted")
=============================================================================
