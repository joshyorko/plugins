# Evaluate native MCP catalog discovery

Runtime 1.2.0 adds discovery for admitted ordinary Actions. Start with default full mode and retain it for callers that depend on a full `tools/list`. Compare a second private start with `--mcp-catalog-mode compact`. Use the same authorized MCP identity and package set. Initialize `/mcp`, send the initialized notification, and retain the negotiated protocol and any MCP session ID. Read `tools/list` and `resources/list` in each mode.

| Inventory | Full (default) | Compact |
| --- | --- | --- |
| Eligible ordinary reader such as `review_document` | Direct listing and native discovery | Discovered through the catalog. Preserve the existing direct name. |
| Write such as `record_review` | Direct | Direct. Discovery can describe it with `catalog_callable: false`. |
| MCP App tools and `ui://` resources, native Canvas/managed tools | Native paths | Same native paths when enabled and authorized. |
| `catalog_search`, `catalog_describe`, `catalog_call` | Advertised when their names are available | Advertised when their names are available. A historical reservation that conflicts keeps the existing tool and preserves direct listing when discovery is incomplete. |

Capture exact tool names, schemas, annotations, and MCP App metadata before and after. Names can be reserved or disambiguated. Compare advertised names and expected coverage instead of predicting a name from a Python identifier. Keep existing direct public names and consumers. Revert to full mode if required tools, Apps, or native surfaces disappear.

For a proved read-only, non-destructive `@tool`, use `read_only_hint=True, destructive_hint=False` and keep a bounded JSON input schema. Review the implementation and its calls before setting these hints. Write/delete operations, notifications, task enqueue, anything with an uncertain side effect, and tools with an unavailable catalog schema stay direct. Catalog metadata can include `meta={"actions.catalog": {"categories": ["text"], "tags": ["review"], "summary": "Count words in a document"}}`. Keep category names useful for search and keep secrets out of descriptions, tags, and examples.

Send the following `tools/call` parameters in order. Substitute observed names and revision values and build arguments from the returned exact schema.

```json
{"name":"catalog_search","arguments":{"query":"document","package":"Text Review","category":"text","limit":10}}
{"name":"catalog_describe","arguments":{"names":["review_document","record_review"],"revision":"<search revision>"}}
{"name":"catalog_call","arguments":{"name":"review_document","revision":"<described revision>","arguments":{"document":{"lines":[{"text":"three sample words"}]}}}}
```

Search results are suggestions. Pass the returned `next_page_token` as `page_token` for the next page. Call only the intended exact tool with authorized arguments, a current revision, a usable schema, and `catalog_callable: true`. A stale response means search and describe again, review any schema or eligibility change, and retry only if the action still matches the request. Exercise the stale negative in the fixture with a prior or synthetic mismatched revision and ensure no action ran. Send `record_review` through `catalog_call` in the fixture and assert refusal with no write. For an authorized write, call the advertised direct tool with its own schema and assert its intended effect on synthetic data. Keep clients on their existing direct paths for Apps and managed tools.

Core 1.1.1 fixes nested Pydantic discovery and invocation. Check that the worker's actual installed `actions-core` meets that floor and rebuild the RCC environment after changing its pin. Inspect the nested fields in the reported schema and make a real call with both valid and invalid nested arguments. Keep existing full mode if the target package cannot meet the compatible Core contract.

Sources at the [Runtime 1.2.0 release revision](https://github.com/joshyorko/actions/tree/9ac8bc591422e12a3a6e583cbac07a12b09e387a) include [catalog projection and eligibility](https://github.com/joshyorko/actions/blob/9ac8bc591422e12a3a6e583cbac07a12b09e387a/action_server/src/actions/server/mcp/catalog.py), [MCP listing and dispatch](https://github.com/joshyorko/actions/blob/9ac8bc591422e12a3a6e583cbac07a12b09e387a/action_server/src/actions/server/mcp/setup_mcp_server_v2.py), and [Core decorators](https://github.com/joshyorko/actions/blob/9ac8bc591422e12a3a6e583cbac07a12b09e387a/actions/src/actions/mcp/__init__.py).
