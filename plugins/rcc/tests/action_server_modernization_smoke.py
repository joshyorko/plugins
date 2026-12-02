"""Exercise a verified published Linux Runtime against disposable existing packages."""

import argparse
from contextlib import closing, contextmanager
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import sqlite3
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

from jsonschema.validators import validator_for
import yaml

FIXTURE = Path(__file__).parent / "fixtures" / "action-server-modernization"
DISCOVERY = {"catalog_search", "catalog_describe", "catalog_call"}
TRANSPORT = {
    "PATH", "LANG", "LC_ALL", "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
    "http_proxy", "https_proxy", "no_proxy",
}


class Mcp:
    def __init__(self, origin, key):
        self.origin = origin
        self.opener = build_opener(ProxyHandler({}))
        self.headers = {
            "Authorization": f"Bearer {key}",
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        }
        self.message_id = 0
        result = self.rpc("initialize", {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "offline-fixture", "version": "1"},
        })
        self.headers["MCP-Protocol-Version"] = result["protocolVersion"]
        self.rpc("notifications/initialized", {}, notification=True)

    def rpc(self, method, params, notification=False, error_contains=None):
        self.message_id += 1
        request = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notification:
            request["id"] = self.message_id
        with self.opener.open(Request(
            self.origin + "/mcp", json.dumps(request).encode(), self.headers,
        ), timeout=90) as response:
            if session := response.headers.get("Mcp-Session-Id"):
                self.headers["Mcp-Session-Id"] = session
            if notification:
                return None
            if response.headers.get_content_type() == "text/event-stream":
                for line in response:
                    if line.startswith(b"data:"):
                        message = json.loads(line[5:])
                        if message.get("id") == self.message_id:
                            break
                else:
                    raise AssertionError(f"Missing MCP response for {method}")
            else:
                message = json.load(response)
        if error_contains is not None:
            assert error_contains in message.get("error", {}).get("message", ""), message
            return None
        assert "error" not in message, (method, message)
        return message["result"]

    def tools(self):
        return {tool["name"]: tool for tool in self.rpc("tools/list", {})["tools"]}

    def call(self, name, arguments):
        return self.rpc("tools/call", {"name": name, "arguments": arguments})


def payload(result):
    values = result.get("structuredContent")
    if values is not None:
        return values
    body = result["content"][0]["text"]
    try:
        return json.loads(body)
    except json.JSONDecodeError:
        return body


def package_files(root, kind, migrate):
    package = root / "package"
    package.mkdir()
    for name in ("text_actions.py", "native_action.py") if kind == "native" else ("text_actions.py",):
        shutil.copyfile(FIXTURE / name, package / name)
    manifest = package / "package.yaml"
    shutil.copyfile(FIXTURE / ("package-native.yaml" if kind == "native" else "package.yaml"), manifest)
    if migrate:
        before = yaml.safe_load(manifest.read_text())
        dependencies = before["dependencies"]
        plan = {
            "schema-version": 1,
            "package-managers": {"conda": "rattler" if kind == "native" else "uv-runtime", "pypi": "uv"},
            "dependencies": {
                "conda-forge": [pin for pin in dependencies["conda-forge"] if not pin.startswith("uv=")],
                "pypi": [pin.replace("=", "==", 1) for pin in dependencies["pypi"]],
            },
        }
        if kind == "native":
            plan["channels"] = ["conda-forge"]
        before.update(dependencies="rcc-provider-plan-v1", rcc=plan)
        manifest.write_text(yaml.safe_dump(before, sort_keys=False))
    return package


def run(runtime, env, log, *args):
    with log.open("wb") as output:
        result = subprocess.run([runtime, *args], env=env, stdout=output, stderr=subprocess.STDOUT, timeout=360)
    if result.returncode:
        raise RuntimeError(f"{args[:2]} exited {result.returncode}; see {log}")
    return log.read_text()


@contextmanager
def serve(runtime, env, root, mode):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    key = secrets.token_hex(32)
    origin = f"http://127.0.0.1:{port}"
    datadir = root / "serve-data"
    with (root / f"start-{mode}.log").open("wb") as output:
        process = subprocess.Popen([
            runtime, "start", "--dir", str(root / "package"), "--datadir", str(datadir),
            "--address", "127.0.0.1", "--port", str(port), "--api-key", key,
            "--actions-sync=true", "--min-processes", "0", "--max-processes", "1",
            "--worker-startup-timeout", "30", "--mcp-catalog-mode", mode, "--full-openapi-spec",
        ], env=env, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            opener = build_opener(ProxyHandler({}))
            for _ in range(240):
                if process.poll() is not None:
                    break
                try:
                    with opener.open(origin + "/openapi.json", timeout=1) as response:
                        assert response.status == 200
                    break
                except (TimeoutError, URLError):
                    time.sleep(0.5)
            else:
                raise AssertionError(f"Runtime did not become ready; see {output.name}")
            assert process.poll() is None, f"Runtime exited; see {output.name}"
            yield origin, key
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=5)


def exercise(runtime, root, kind, migrate, profile_path=None):
    package = package_files(root, kind, migrate)
    original = (package / "package.yaml").read_bytes()
    env = {name: os.environ[name] for name in TRANSPORT if name in os.environ}
    for name in ("home", "tmp", "zips"):
        (root / name).mkdir()
    env.update(HOME=str(root / "home"), ACTIONS_HOME=str(root / "home" / "actions"),
               ROBOTS_HOME=str(root / "home" / "robots"), TMPDIR=str(root / "tmp"))
    assert run(runtime, env, root / "version.log", "version").strip() == "1.2.0"
    if profile_path is not None:
        run(runtime, env, root / "profile-import.log", "env", "profile", "import",
            "--target", "actions", "--filename", str(profile_path), "--switch")
    profile = run(runtime, env, root / "profile.log", "env", "profile", "status", "--target", "actions", "--json")
    assert json.loads(profile)["rcc_version"] == "v18.20.0", profile
    print(profile.strip())
    run(runtime, env, root / "build.log", "package", "build", "--input-dir", str(package),
        "--output-dir", str(root / "zips"), "--datadir", str(root / "build-data"), "--json")
    assert len(list((root / "zips").glob("*.zip"))) == 1
    run(runtime, env, root / "import.log", "import", "--dir", str(package), "--datadir", str(root / "serve-data"))
    data = {"document": {"lines": [{"text": "three sample words"}]}}
    expected = {"words": 3, "python": "3.12.15" if kind == "native" else "3.12.11",
                "core": "1.1.1", "helper": "1.0.3"}
    with serve(runtime, env, root, "full") as (origin, key):
        mcp = Mcp(origin, key)
        full = mcp.tools()
        print("Full:", sorted(full), flush=True)
        assert {"review_document", "record_review", "open_review"} | DISCOVERY <= full.keys()
        direct = mcp.call("review_document", data)
        assert not direct.get("isError") and payload(direct) == expected, direct
        if kind == "native":
            assert payload(mcp.call("native_zlib_version", {})) == "1.3.2"
        if kind == "python" and not migrate:
            endpoint = origin + "/api/managed-work-items/v1/decisions/evaluate"
            for headers, code in (({}, 401), ({"Authorization": f"Bearer {key}"}, 503)):
                req = Request(endpoint, b"{}", {"Content-Type": "application/json", **headers})
                try:
                    mcp.opener.open(req, timeout=10).close()
                except HTTPError as exc:
                    assert exc.code == code, exc
                    if code == 503:
                        assert json.load(exc)["error"]["code"] == "unconfigured"
                else:
                    raise AssertionError(f"Decisions did not return {code}")
            print("PASS Decisions fixture returned 401/503 unconfigured", flush=True)
    with serve(runtime, env, root, "compact") as (origin, key):
        mcp = Mcp(origin, key)
        compact = mcp.tools()
        print("Compact:", sorted(compact), flush=True)
        assert set(full) - set(compact) == ({"review_document", "native_zlib_version"} if kind == "native" else {"review_document"})
        assert full["record_review"] == compact["record_review"]
        assert full["open_review"] == compact["open_review"]
        assert compact["open_review"]["_meta"]["ui"]["resourceUri"] == "ui://review/panel"
        panel = mcp.rpc("resources/read", {"uri": "ui://review/panel"})["contents"][0]
        assert panel["mimeType"] == "text/html;profile=mcp-app" and "Text review" in panel["text"]
        package_name = "Native Text Review" if kind == "native" else "Text Review"
        search = payload(mcp.call("catalog_search", {
            "query": "document", "package": package_name, "category": "text", "limit": 10,
        }))
        assert [(entry["name"], entry["categories"]) for entry in search["results"]] == [("review_document", ["text"])]
        assert search["results"][0]["package"] == package_name, search
        revision = search["revision"]
        describe = payload(mcp.call("catalog_describe", {"names": ["review_document", "record_review"], "revision": revision}))
        reader, writer = describe["results"]
        assert reader["catalog_callable"] and not writer["catalog_callable"]
        schema = reader["input_schema"]
        assert schema == full["review_document"]["inputSchema"], schema
        validator = validator_for(schema)(schema)
        assert validator.is_valid(data)
        assert not validator.is_valid({"document": {"lines": [{"unexpected": "value"}]}})
        args = {"name": "review_document", "revision": revision, "arguments": data}
        assert payload(mcp.call("catalog_call", args)) == expected
        mcp.rpc("tools/call", {
            "name": "catalog_call", "arguments": {**args, "arguments": {"document": {"lines": 3}}},
        }, error_contains="do not conform to the expected API")
        database = (root / "serve-data" / "server.db").as_uri() + "?mode=ro"
        with closing(sqlite3.connect(database, uri=True)) as connection:
            runs_before = connection.execute("SELECT count(*) FROM run").fetchone()
            stale = mcp.call("catalog_call", {**args, "revision": "stale-fixture"})
            assert stale.get("isError") and payload(stale)["stale"]
            assert connection.execute("SELECT count(*) FROM run").fetchone() == runs_before
        history = root / "serve-data" / "history.txt"
        write_args = {"text": "fixture history"}
        blocked = mcp.call("catalog_call", {"name": "record_review", "revision": revision, "arguments": write_args})
        assert blocked.get("isError") and "native direct tool" in payload(blocked)["error"]
        assert not history.exists()
        assert payload(mcp.call("record_review", write_args)) == "fixture history"
        assert history.read_text() == "fixture history"
    assert (package / "package.yaml").read_bytes() == original
    print(
        f"PASS {kind} {'guarded migration' if migrate else 'provider preserved'}: "
        "build, import, full and compact MCP, manifest unchanged", flush=True,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", required=True, type=Path, help="Digest-verified installed action-server")
    parser.add_argument("--scratch", required=True, type=Path, help="Parent for a new private test directory")
    parser.add_argument("--case", choices=["baseline", "uv", "native-baseline", "rattler"], required=True)
    parser.add_argument("--profile", type=Path, help="Approved fixture-only RCC transport profile")
    args = parser.parse_args()
    kind = "native" if args.case in ("native-baseline", "rattler") else "python"
    root = Path(tempfile.mkdtemp(prefix=f"{args.case}-", dir=args.scratch))
    print(f"Private fixture logs: {root}", flush=True)
    exercise(str(args.runtime.resolve()), root, kind, args.case in ("uv", "rattler"), args.profile)


if __name__ == "__main__":
    main()
