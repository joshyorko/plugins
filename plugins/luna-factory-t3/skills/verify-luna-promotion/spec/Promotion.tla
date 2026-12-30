----------------------------- MODULE Promotion -----------------------------
VARIABLES result, phase, wins, receipts
vars == <<result, phase, wins, receipts>>
Arms == {"a", "b"}
Outcomes == {"gain", "regression", "unpriced", "tie"}
Init ==
    /\ result \in [Arms -> Outcomes]
    /\ phase = [i \in Arms |-> "new"]
    /\ wins = {}
    /\ receipts = {}
Assess ==
    \E i \in Arms :
        /\ phase[i] = "new"
        /\ phase' = [phase EXCEPT ![i] = "assessed"]
        /\ wins' = IF result[i] = "gain" THEN wins \cup {i} ELSE wins
        /\ UNCHANGED <<result, receipts>>
Record ==
    \E i \in Arms :
        /\ phase[i] = "assessed"
        /\ receipts = {}
        /\ receipts' = receipts \cup {i}
        /\ phase' = [phase EXCEPT ![i] = "posted"]
        /\ UNCHANGED <<result, wins>>
Conflict ==
    \E i \in Arms :
        /\ phase[i] = "assessed"
        /\ receipts # {}
        /\ phase' = [phase EXCEPT ![i] = "stale"]
        /\ UNCHANGED <<result, wins, receipts>>
Replay ==
    /\ receipts # {}
    /\ UNCHANGED vars
Done ==
    /\ \A i \in Arms : phase[i] \in {"posted", "stale"}
    /\ UNCHANGED vars
Next == Assess \/ Record \/ Conflict \/ Replay \/ Done
Coverage == \A i \in wins : result[i] # "regression"
Priced == \A i \in wins : result[i] # "unpriced"
StrictGain == \A i \in wins : result[i] # "tie"
SingleSuccessor == \A i, j \in receipts : i = j
=============================================================================
