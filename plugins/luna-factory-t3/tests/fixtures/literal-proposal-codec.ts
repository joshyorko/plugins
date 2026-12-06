// Disposable workflow only. Exercises the JSON decoder used for T3.agent returns without a provider.
// Struct decoding can strip excess properties before the receiver sees them. Preserve keys first.
const proposal = Schema.StructWithRest(Schema.Struct({ text: Schema.String }), [Schema.Record(Schema.String, Schema.String)]).check(
  Schema.makeFilter((value) => Object.keys(value).length === 1),
);
const report = Schema.Struct({ text: Schema.String, rejectedExtraKey: Schema.Boolean, rejectedWrongType: Schema.Boolean });

T3.workflow("literal-proposal-codec", { version: 1, payload: Schema.Struct({}), returns: report },
  Effect.fn(function* () {
    return yield* T3.step("check-structured-proposal", { returns: report }, Effect.gen(function* () {
      const wire = Schema.toJsonSchemaDocument(proposal, { onExcessProperty: "error" }).schema;
      if (wire.type !== "object" || !wire.required?.includes("text") || wire.properties?.text?.type !== "string") {
        return yield* Effect.fail(new Error("Unexpected provider-facing proposal schema"));
      }
      const decode = Schema.decodeEffect(Schema.toCodecJson(proposal));
      const valid = yield* decode({ text: "Save, then restart." });
      const extra = yield* Effect.result(decode({ text: "ok", path: "outside.txt" }));
      const wrong = yield* Effect.result(decode({ text: 42 }));
      if (extra._tag !== "Failure" || wrong._tag !== "Failure") {
        return yield* Effect.fail(new Error("Proposal codec accepted an invalid shape"));
      }
      return { text: valid.text, rejectedExtraKey: true, rejectedWrongType: true };
    }));
  }),
);
