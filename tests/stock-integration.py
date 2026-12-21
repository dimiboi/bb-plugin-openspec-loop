"""Exercise the packaged plugin in a disposable stock BB server, host and project."""
import argparse
import contextlib
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import shlex
import signal
import socket
import sqlite3
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen

from bb_test_instance import (REPO, CLI, APP, NODE, DisposableBB, copy_package,
                              port, until, service, inventory, stop_on_signals)

WORKER_PROVIDER = "acp-loop-fixture"
WORKER_MODEL = "fixture"
WORKER_REASONING = "medium"
MIXED_PROVIDER = "acp-loop-mixed"
UNKNOWN_PROVIDER = "acp-loop-unknown"

def worker_selection(provider=WORKER_PROVIDER):
    return dict(provider=provider, model=WORKER_MODEL, reasoningLevel=WORKER_REASONING)

def rpc(bb, root, method, value=None, context=None):
    if value is None:
        return bb("plugin", "rpc", "call", "openspec-loop", method, context=context)
    path=root/"rpc-input.json"
    path.write_text(json.dumps(value))
    return bb("plugin", "rpc", "call", "openspec-loop", method, "--input-file", str(path), context=context)

def check_execution(call, expected):
    assert dict(provider=call["resolvedProvider"],model=call["resolvedModel"],
                reasoningLevel=call["resolvedReasoningLevel"]) == expected,call

def fixture_package(root, launch_control=False, case=None):
    package = copy_package(root)
    if case in ("verify-only", "verify-fallback", "missing-exit"):
        pinned="v"+(package/".node-version").read_text().strip()
        def node(*args):
            return subprocess.check_output([NODE,*args],cwd=package,text=True).strip()
        assert node("--version")==pinned
        assert node("-p",'require("node:child_process").execFileSync("node",["--version"],{encoding:"utf8"}).trim()')==pinned
        assert node("-p",'require.resolve("@get-bb/plugin-sdk")').endswith("/dist/index.js")
        assert node("-e",'const db = new (require("better-sqlite3"))(":memory:"); console.log(db.prepare("SELECT 1 AS ok").get()); db.close()')=="{ ok: 1 }"
        assert tuple(map(int,json.loads((APP/"package.json").read_text())["version"].split(".")))>=(0,52,0)
    if case == "node-free-path":
        stock=package/"src/stock.ts"
        source=stock.read_text()
        anchor='    const response = await fetch(new URL("/api/v1/plugins/workflows/cli", serverUrl), {'
        assert source.count(anchor)==1
        source=source.replace(anchor, '    auditRoute(argv);\n'+anchor)
        start='  let cursor: number | null = 0;'
        end='  return { run, calls };'
        assert source.count(start)==source.count(end)==1
        source=source.replace(start, '  if (complete) auditRoute({ strict: "begin", runId: id });\n'+start)
        source=source.replace(end,
            '  if (complete) auditRoute({ strict: "end", runId: id, callIds: calls.map(call => call.id) });\n'+end)
        stock.write_text('import { appendFileSync } from "node:fs";\n'
            'import { join } from "node:path";\n'
            'const auditRoute = (entry: unknown) => appendFileSync(join(process.env.LOOP_LAUNCH_CONTROL!, "route.jsonl"), JSON.stringify(entry) + "\\n");\n'
            +source)
    if case == "archive-dispatch":
        workflow = package / "src/workflow.ts"
        source = workflow.read_text()
        anchor = "  if (!retried[stage]) return await agent(prompt(), options);"
        assert source.count(anchor) == 1
        workflow.write_text(source.replace(anchor,
            '  if (stage === "Archive") options.model = "unavailable-fixture-model";\n' + anchor))
    if case=="recovery":
        loop=package/"src/loop.ts"
        source=loop.read_text()
        anchor="      throw new Error(\"Worker inventory coverage unavailable: thread list at offset \" + offset + \", limit \" + limit + \": \" + error);\n    });"
        assert source.count(anchor)==1
        source=source.replace(anchor, anchor[:-1]+'.then(rows => {\n'
            '      appendFileSync(fixturePath("inventory.jsonl"), JSON.stringify({ archived, limit, offset, rows: rows.map(r => [r.id, r.activity]) }) + "\\n");\n'
            '      return offset && existsSync(fixturePath("drop-inventory-tail")) ? [] : rows;\n'
            '    });')
        # The newline keeps the anchor off the deeper-indented copy in the retry gate.
        anchor="\n    const listed = await listWorkers(r);"
        assert source.count(anchor)==1
        source=source.replace(anchor, anchor+'\n'
            '    if (existsSync(fixturePath("pause-after-inventory"))) {\n'
            '      writeFileSync(fixturePath("inventory-ready"), "");\n'
            '      while (existsSync(fixturePath("pause-after-inventory"))) await delay(50);\n'
            '    }')
        anchor="    const { backgroundTasks } = await bb.sdk.threads.experimental_backgroundTasks.list({ threadId });"
        assert source.count(anchor)==1
        source=source.replace(anchor,
            '    if (existsSync(fixturePath("fail-task-detail"))) throw Error("Fixture task detail read failed");\n'+anchor)
        anchor="  const host = bb.hosts.experimental_client({ contract: hostContract });"
        assert source.count(anchor)==1
        source=source.replace(anchor,
            '  const tasks = bb.sdk.threads.experimental_backgroundTasks;\n'
            '  const stop = tasks.stop.bind(tasks);\n'
            '  tasks.stop = args => { appendFileSync(fixturePath("unexpected-stop"), JSON.stringify(args)); return stop(args); };\n'+anchor)
        loop.write_text('import { appendFileSync, existsSync, writeFileSync } from "node:fs";\n'
            'import { join } from "node:path";\n'
            'import { setTimeout as delay } from "node:timers/promises";\n'
            'const fixturePath = (name: string) => join(process.env.LOOP_LAUNCH_CONTROL!, name);\n'+source)
    if case in ("verify-settlement","interrupted-restart","interrupted-stop"):
        loop=package/"src/loop.ts"
        source=loop.read_text()
        anchor="  const host = bb.hosts.experimental_client({ contract: hostContract });"
        assert source.count(anchor)==1
        task_read="    const { backgroundTasks } = await bb.sdk.threads.experimental_backgroundTasks.list({ threadId });"
        assert source.count(task_read)==1
        source=source.replace(task_read,task_read+'\n'
            '    const flag = join(process.env.LOOP_LAUNCH_CONTROL, "pause-after-task-read");\n'
            '    if (existsSync(flag) && readFileSync(flag, "utf8") === threadId) {\n'
            '      writeFileSync(flag + ".ready", JSON.stringify(backgroundTasks));\n'
            '      while (existsSync(flag)) await wait(30);\n'
            '    }')
        loop.write_text('import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";\n'
            'import { setTimeout as wait } from "node:timers/promises";\n'
            'import { join } from "node:path";\n'+source.replace(anchor,
            '  function audit(area, methods) {\n'
            '    for (const method of methods) {\n'
            '      const original = area[method].bind(area);\n'
            '      area[method] = args => {\n'
            '        appendFileSync(join(process.env.LOOP_LAUNCH_CONTROL, "unexpected-worker-control"), method + "\\n");\n'
            '        return original(args);\n'
            '      };\n'
            '    }\n'
            '  }\n'
            '  audit(bb.sdk.threads, ["stop", "archive", "unarchive", "send", "retry"]);\n'
            '  audit(bb.sdk.threads.experimental_backgroundTasks, ["stop"]);\n'+anchor))
        server=package/"server.ts"
        source=server.read_text()
        anchor="  const api = loop(bb, undefined, choices);"
        assert source.count(anchor)==1
        server.write_text('import { existsSync, readFileSync, writeFileSync } from "node:fs";\n'
            'import { join } from "node:path";\n'
            'import { setTimeout as wait } from "node:timers/promises";\n'+source.replace(anchor,anchor+'\n'
            '  bb.experimental_hooks.on("message.dispatch", async ({ thread, initiator, originPluginId, input }) => {\n'
            '    const correcting = originPluginId === "workflows" && input.text.includes("Corrective turn 1 of 2.");\n'
            '    const retrying = input.text.includes("Please continue.");\n'
            '    const flag = join(process.env.LOOP_LAUNCH_CONTROL, correcting ? "pause-correction-dispatch" :\n'
            '      retrying ? "pause-retry-dispatch" : "pause-restart-dispatch");\n'
            '    if ((correcting || retrying || initiator === "system") && existsSync(flag) &&\n'
            '        (correcting || readFileSync(flag, "utf8") === thread.id)) {\n'
            '      writeFileSync(flag + ".ready", thread.id);\n'
            '      while (existsSync(flag)) await wait(30);\n'
            '    }\n'
            '    return { action: "proceed" };\n'
            '  });'))
    if launch_control:
        stock=package/"src/stock.ts"
        source=stock.read_text()
        anchor='    async launch(script: string, args: unknown, predecessor: string | null) {'
        ack='      if (envelope.exitCode === 0)'
        assert source.count(anchor)==source.count(ack)==1
        stock.write_text('import { appendFileSync, existsSync, writeFileSync } from "node:fs";\n'
            'import { join } from "node:path";\n'
            'import { setTimeout as delay } from "node:timers/promises";\n' + source.replace(anchor,anchor+'\n'
            '      const control = process.env.LOOP_LAUNCH_CONTROL!;\n'
            '      const controlPath = (file: string) => join(control, file);\n'
            '      appendFileSync(controlPath("dispatch.jsonl"), JSON.stringify({ script, args, predecessor }) + "\\n");\n'
            '      if (existsSync(controlPath("pause-launch"))) {\n'
            '        writeFileSync(controlPath("launch-ready"), "");\n'
            '        while (existsSync(controlPath("pause-launch"))) await delay(50);\n'
            '      }\n'
            '      if (existsSync(controlPath("drop-before"))) throw Error("Fixture stopped before launch");'
            ).replace(ack,
            '      if (existsSync(controlPath("drop-ack"))) {\n'
            '        writeFileSync(controlPath("lost-ack"), JSON.stringify(envelope));\n'
            '        throw Error("Fixture lost launch acknowledgement");\n'
            '      }\n'
            +ack))
    return package

def write_greeting_plan(change, name="Greeting", capability="greeting"):
    (change/"specs"/capability).mkdir(parents=True)
    for file,contents in {".openspec.yaml":"schema: spec-driven","proposal.md":"## Why\nPeople need greetings.\n\n## What Changes\nGreet the user.",
         "design.md":"## Decisions\nUse greeting.txt.","tasks.md":"- [ ] Create greeting.txt",
         "specs/"+capability+"/spec.md":"## ADDED Requirements\n\n### Requirement: "+name+"\nThe application SHALL greet users.\n\n#### Scenario: Read greeting\n- **WHEN** read\n- **THEN** it says Hello"}.items():
        (change/file).write_text(contents+"\n")

def write_worker_skills(workspace):
    for name in ["apply-change","verify-change","update-change"]:
        path=workspace/"fixture-skills"/("openspec-"+name)/"SKILL.md"
        path.parent.mkdir(parents=True)
        path.write_text("---\nname: openspec-"+name+"\ndescription: Fixture skill.\n---\nRecord the evidence word fixture-"+name+".\n")

def resolve_picker_route(root, project_id, projects, primary_host_id, hosts):
    payload = json.dumps(dict(projectId=project_id, projects=projects, primaryHostId=primary_host_id, hosts=hosts))
    output = subprocess.check_output([NODE, "--disable-warning=ExperimentalWarning", "--experimental-strip-types", "-e",
        'import { resolvePickerRoute } from "./src/picker-routing.ts"; const input = JSON.parse(process.argv[1]);'
        'process.stdout.write(JSON.stringify(resolvePickerRoute(input.projectId, input.projects, input.primaryHostId, input.hosts)));', payload],
        cwd=REPO, text=True)
    return json.loads(output)

def raw_bb(env, checkout, *args):
    return subprocess.run([NODE, CLI, *args, "--json"], cwd=checkout, env=env,
                          capture_output=True, text=True, timeout=55)

def provider_models(env, checkout, *args):
    result = raw_bb(env, checkout, "provider", "models", WORKER_PROVIDER, *args)
    assert result.returncode == 0, result.stderr or result.stdout
    return json.loads(result.stdout)

def phase_models_checks(root, bb, env, checkout, url, m, project_id, case):
    host_id_file = root / "instance" / "host-id"
    if case == "phase-models-no-primary":
        assert not host_id_file.exists(), "no-primary instance must not record a server host-id"
    else:
        assert host_id_file.exists() and m["id"] in host_id_file.read_text(), host_id_file
    machines = bb("machine", "list")
    projects = bb("project", "list")
    hosts = [dict(id=row["id"], name=row.get("name", row["id"]), status=row["status"], type=row["type"])
             for row in machines]
    project_rows = [dict(id=row["id"], sources=[dict(hostId=s["hostId"], isDefault=s["isDefault"])
                                                for s in row.get("sources", [])]) for row in projects]
    primary_host_id = None if case == "phase-models-no-primary" else m["id"]
    route = resolve_picker_route(root, None, project_rows, primary_host_id, hosts)
    assert route and route["hostId"] == m["id"] and not route["fromProject"], route
    if case == "phase-models-no-primary":
        unrouted = raw_bb(env, checkout, "provider", "models", WORKER_PROVIDER)
        assert unrouted.returncode == 0 and json.loads(unrouted.stdout) == [], unrouted.stdout
        route = resolve_picker_route(root, project_id, project_rows, None, hosts)
        assert route and route["hostId"] == m["id"] and route["fromProject"], route
        for args in (("--machine", m["id"]), ("--machine", m["id"], "--project", project_id)):
            assert any(row.get("model") == WORKER_MODEL or row.get("id") == WORKER_MODEL
                       for row in provider_models(env, checkout, *args)), args
    else:
        assert provider_models(env, checkout) == provider_models(env, checkout, "--machine", m["id"])

def phase_models_browser(root, bb, env, checkout, url, m, project_id):
    if not os.environ.get("LOOP_TEST_SETTINGS_BROWSER"):
        print(json.dumps(dict(case="phase-models-no-primary", browser="skipped")))
        return
    bb("settings", "general", "onboardingCompletedAt", '"2026-01-01T00:00:00.000Z"')
    # Only the fixture providers may offer models, so Choose must save the fixture default.
    for row in json.loads(raw_bb(env, checkout, "provider", "list").stdout):
        if not row["id"].startswith("acp-loop-"):
            raw_bb(env, checkout, "provider", "disable", row["id"])
    print("Available after disable:", [(row["id"], row.get("available")) for row in json.loads(raw_bb(env, checkout, "provider", "list").stdout)])
    print("Host available after disable:", [(row["id"], row.get("available")) for row in json.loads(raw_bb(env, checkout, "provider", "list", "--machine", m["id"]).stdout)])
    ambient = {k: v for k, v in os.environ.items() if k.startswith("BB_")}
    environment = json.loads(subprocess.check_output([NODE, CLI, "environment", "show", ambient["BB_ENVIRONMENT_ID"], "--json"],
                                                     text=True))
    host_id = environment["hostId"]
    def ambient_bb(*args):
        result = subprocess.run([NODE, CLI, *args, "--json"], env={**os.environ, **ambient},
                                capture_output=True, text=True, timeout=120)
        assert result.returncode == 0, result.stderr or result.stdout
        return json.loads(result.stdout)
    script = (REPO / "tests" / "fixtures" / "phase-models-settings.mjs").read_text()
    script = script.replace("__LOOP_SETTINGS_URL__", url).replace("__LOOP_HOST_NAME__", m.get("name", m["id"]))
    script_path = root / "phase-models-settings.mjs"
    script_path.write_text(script)
    opened = ambient_bb("browser-automation", "open", "--backend", "local", "--headless", "--machine", host_id)
    session = opened["id"]
    try:
        run = ambient_bb("browser-automation", "run", session, "--script-file", str(script_path),
                         "--script-host", host_id, "--timeout", "90s")
        print("Browser run:", json.dumps(run)[:8000])
        settings = rpc(bb, root, "readSettings", context={"BB_PROJECT_ID": project_id})
        print("Settings after browser:", json.dumps(settings)[:2000])
        assert settings.get("projects", {}).get(project_id, {}).get("Verify") == worker_selection(MIXED_PROVIDER), run
        print(json.dumps(dict(case="phase-models-no-primary", browser="passed",
                              screenshot=(run.get("images") or [{}])[0].get("path"))))
    finally:
        subprocess.run([NODE, CLI, "browser-automation", "close", session, "--json"],
                       env={**os.environ, **ambient}, capture_output=True, text=True, timeout=60)

def run(root, case):
    # The stale-release case settles a handoff exactly as close-apply does, then deletes its owner.
    stale = case == "stale-release"
    if stale: case = "close-apply"
    instance = DisposableBB(root, separate_host_data_dir=case == "phase-models-no-primary")
    server, daemon, url, env = instance.server, instance.daemon, instance.url, instance.env
    node_free=case=="node-free-path"
    launch_control=case in ("ownership", "retention")
    selection_case=case == "phase-models"
    lifecycle=case in ("fresh", "recovery", "verify-settlement")
    verify_recovery=case in ("verify-only", "verify-fallback", "missing-exit")
    interrupted=case in ("interrupted-restart", "interrupted-stop")
    if launch_control or lifecycle or verify_recovery or selection_case or node_free or interrupted:
        env["LOOP_LAUNCH_CONTROL"]=str(root)
    if case=="retention":
        clock=root/"clock.mjs"
        clock.write_text('import { readFileSync } from "node:fs";\n'
                         'const now=Date.now.bind(Date);\n'
                         'Date.now=()=>{try{return now()+Number(readFileSync(new URL("./clock-offset",import.meta.url)));}'
                         'catch{return now();}};\n')
        env["NODE_OPTIONS"]=(env.get("NODE_OPTIONS","")+" --import="+clock.as_uri()).strip()
    server_env={**env, "BB_SERVER_BIND_HOST":"127.0.0.1", "NODE_ENV":"production",
                "BB_APP_VERSION":json.loads((APP/"package.json").read_text())["version"]}
    server_runtime=NODE
    # Keep the packaged server in the fixture's process group. The CLI launcher can detach it.
    server_entry="../server/dist/index.js"
    server_args=[]
    if node_free:
        home=root/"home"
        home.mkdir(exist_ok=True)
        env["HOME"]=str(home)
        server_env["PATH"]="/usr/bin:/bin:/usr/sbin:/sbin"
        for command in ("node", "bb"):
            assert shutil.which(command,path=server_env["PATH"]) is None
        # BB adds the directory of a runtime named node to the server's PATH.
        server_runtime=str(root/"standalone-runtime")
        shutil.copy2(NODE,server_runtime)
        host_bin=root/"host-bin"
        host_bin.mkdir()
        codex=host_bin/"codex"
        codex.write_text("#!/bin/sh\nexec "+shlex.join([NODE,str(REPO/"tests/fixtures/codex-catalog.mjs")])+"\n")
        codex.chmod(0o755)
        env["PATH"]=str(host_bin)+os.pathsep+env["PATH"]
    checkout = instance.checkout
    if node_free:
        subprocess.run(["git","-C",str(checkout),"-c","user.name=Loop Fixture","-c","user.email=fixture@example.invalid",
                        "commit","-qm","Fixture root","--allow-empty"], env=env,check=True)
    instance.server_env, instance.server_runtime = server_env, server_runtime
    bb = instance.bb
    with instance:
        daemon_services, launch_daemon = instance.daemon_services, instance.launch_daemon
        m, project_id, base = instance.machine, instance.project_id, instance.base
        bb("plugin","enable","provider-acp")
        if node_free:
            bb("plugin","enable","provider-codex")
        agent={"id":"loop-fixture","displayName":"Loop fixture","command":NODE,
               "args":[str(REPO/"tests/fixtures/agent.mjs")],"env":{"LOOP_FIXTURE_ROOT":str(root)},
               "nativeReasoning":{"configId":"reasoning","supportedLevels":[WORKER_REASONING],"defaultLevel":WORKER_REASONING},
               "nativeSkillRoots":{"project":["fixture-skills"]}}
        agents=[agent]
        if selection_case or case=="verify-only" or case=="phase-models-no-primary":
            agents.append({**agent,"id":"loop-mixed","displayName":"Loop alternate"})
        if selection_case:
            unknown={**agent,"id":"loop-unknown","displayName":"Loop unknown"}
            del unknown["nativeReasoning"]
            agents.append(unknown)
        bb("plugin","config","provider-acp","set","customAgents",json.dumps(agents))
        if node_free:
            node_free_fixture(bb, base, project_id, m["id"], root, checkout, case, env)
            return
        package=fixture_package(root,launch_control=launch_control or lifecycle or verify_recovery or selection_case or interrupted,case=case)
        bb("plugin","install",str(package),"--yes")
        if case in ("phase-models", "phase-models-no-primary"):
            phase_models_checks(root, bb, env, checkout, url, m, project_id, case)
            if case == "phase-models-no-primary":
                phase_models_browser(root, bb, env, checkout, url, m, project_id)
                return
        root_spec=checkout/"openspec"
        specs=root_spec/"specs"
        for capability in ["arrival", "departure"]:
            directory=specs/capability
            directory.mkdir(parents=True)
            (directory/"spec.md").write_text(
                f"# {capability} Specification\n\n## Purpose\nDescribe the existing {capability} behavior.\n\n"
                f"## Requirements\n\n### Requirement: {capability}\nThe application SHALL record {capability}.\n\n"
                f"#### Scenario: Registered {capability}\n- **WHEN** registered\n- **THEN** a record exists\n")
        baseline=inventory(specs)
        change=root_spec/"changes"/"show-greeting"
        (root_spec/"config.yaml").write_text("schema: spec-driven\n")
        write_greeting_plan(change)
        write_worker_skills(checkout)
        if case=="recovery":
            # A leftover declaration from an older version: no start or Verify step may run its command.
            (checkout/"openspec-loop.json").write_text(json.dumps(dict(checks=[dict(id="leftover",command="touch "+shlex.quote(str(root/"leftover-check-ran")),timeoutMs=60000)]))+"\n")
        if launch_control:
            args=(bb, base, project_id, m["id"], checkout, root, url)
            if case=="ownership": ownership_fixture(*args)
            else: retention_fixture(*args)
            return
        def save_preference(context, project_id, phase, selection):
            return rpc(bb,root,"savePreferences",dict(projectId=project_id,phases=[phase],selection=selection),context)
        if selection_case or case=="verify-only":
            ready_settings=os.environ.get("LOOP_TEST_SETTINGS_URL") if selection_case else None
            if ready_settings:
                bb("settings","general","onboardingCompletedAt",'"2026-01-01T00:00:00.000Z"')
                Path(ready_settings).write_text(url)
                until(lambda:rpc(bb,root,"readSettings",context=base)["all"].get("Verify")==worker_selection(MIXED_PROVIDER),300)
            else:
                assert rpc(bb,root,"readSettings",context=base)=={"all":{},"projects":{}}
                save_preference(base,None,"Verify",worker_selection(MIXED_PROVIDER))
            assert rpc(bb,root,"readSettings",context=base)["all"]["Verify"]==worker_selection(MIXED_PROVIDER)
        if selection_case:
            def history_page(run_id, context):
                rows=subprocess.check_output([CLI,"workflows","history",run_id,"--limit","10"],
                                             env={**env,**context},cwd=checkout,text=True)
                return [json.loads(row) for row in rows.splitlines()]
            def outcome(*argv, context):
                return subprocess.run([NODE,CLI,*argv,"--json"],cwd=checkout,env={**env,**context},
                                      capture_output=True,text=True,timeout=55)
            unknown=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                       "--provider",UNKNOWN_PROVIDER,"--model",WORKER_MODEL,"--prompt","Ready",context=base)
            unknown_ctx={**base,"BB_THREAD_ID":unknown.get("thread",unknown)["id"]}
            bb("thread","wait",unknown_ctx["BB_THREAD_ID"],"--status","idle","--timeout","30s",context=unknown_ctx)
            literal='export const meta = { name: "test-selection", description: "Test a stock selection" };\n'
            explicit=literal+'return await agent("Ready", '+json.dumps(worker_selection(UNKNOWN_PROVIDER))+');'
            rejected=outcome("workflows","validate","--script",explicit,context=unknown_ctx)
            assert rejected.returncode and "Could not verify reasoning level" in (rejected.stdout+rejected.stderr),rejected
            db_path=root/"instance/plugins/openspec-loop/data.db"
            def saved_handoffs():
                with sqlite3.connect(db_path) as db:
                    return db.execute("SELECT id, body FROM workflow_handoffs ORDER BY id").fetchall()
            assert saved_handoffs()==[]
            rejected=outcome("openspec-loop","start","show-greeting",context=unknown_ctx)
            error=rejected.stdout+rejected.stderr
            assert rejected.returncode and "BB could not verify the reasoning level" in error and "Retry" in error,rejected
            for phase in ["Review","Revise","Apply","Archive"]:
                assert f"supported override for {phase}" in error,error
            assert "supported override for Verify" not in error
            assert saved_handoffs()==[] and fixture_dispatches(root)==[]
            implicit=literal+'return await agent("Ready");'
            probe=bb("workflows","run","--script",implicit,context=unknown_ctx)["runId"]
            probe_rows=until(lambda:(rows if (rows:=history_page(probe,unknown_ctx))[0]["status"]=="succeeded" else None),90)
            check_execution(next(row for row in probe_rows if row["type"]=="call"),worker_selection(UNKNOWN_PROVIDER))
            assert len(bb("workflows","list",context=unknown_ctx))==1
            (root/"close-archive").touch()
            print(json.dumps(dict(case="implicit-only",liveCall=probe,zeroNewReservations=True)))
        if selection_case or case.startswith("close-") or case in ("apply-drift","apply-drift-limit"):
            (root/case).touch()
        elif case == "fresh":
            (root/"early-observe").touch()
            (root/"check-assignment-delivery").touch()
        elif case == "content":
            (root/"pause-observe").touch()
        elif case == "verify-settlement":
            # Loop retries a failed Verify call once, so the failed Verify disposition is two refused calls.
            (root/"fail-verify").write_text("2")
            (root/"in-turn-apply-repair").touch()
        elif verify_recovery:
            (root/"fail-verify").write_text("2")
        elif interrupted:
            # Every Verify prompt is refused with a transport failure until the trial clears the flag. The parent
            # misses the completion notice, so only background recovery can continue.
            (root/"fail-verify").write_text("always")
            (root/"fail-verify-message").write_text("getaddrinfo ENOTFOUND fixture.example.com")
            (root/"ignore-notice").touch()
        else:
            (root/"drop-response").touch()
        if lifecycle:
            (root/"pause-first").touch()
        if case in ("fresh","mode","recovery"):
            (root/"pause-observe").touch()
        thread=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                  "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","LOOP_FIXTURE_START",context=base)
        parent=thread.get("thread",thread)["id"]
        ctx={**base,"BB_THREAD_ID":parent}
        def prepared():
            errors=[e for e in events(root) if e["action"]=="error"]
            if errors: raise RuntimeError(str(errors[-1]))
            return json.loads((root/"submission.json").read_text())
        submission=until(prepared,120)
        assert not submission["submit"] and not (checkout/".bb/workflows").exists()
        workflow=submission["workflowId"]
        source=subprocess.check_output([NODE,"--input-type=module","-e",
                'import {workflowSource} from "./src/workflow.ts"; process.stdout.write(workflowSource)'],
                cwd=package,text=True)
        def history_for(run_id):
            output=subprocess.check_output([CLI,"workflows","history",run_id,"--limit","100"],
                                           env={**env,**ctx},cwd=checkout,text=True)
            return [json.loads(line) for line in output.splitlines()]
        def calls_for(run_id):
            return [row for row in history_for(run_id) if row["type"]=="call"]
        def parent_event(action, **fields):
            return next((e for e in events(root) if e.get("thread")==parent and e["action"]==action
                         and all(e.get(key)==value for key,value in fields.items())),None)
        def assert_active_after_receipt(receipt):
            run_id=receipt["workflowId"]
            bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
            until(lambda:any(e["action"]=="cleared" and e.get("runId")==run_id and e["stage"]=="Review"
                             for e in events(root)))
            run=history_for(run_id)[0]
            assert run["originThreadId"]==parent and run["status"]=="running" and run["phase"]=="Review",run
            assert receipt["stockStatus"] in ("queued","running"),receipt
            phase=receipt.get("phase")
            assert phase in (None,"Review") and (phase or "phase pending") in receipt["report"],receipt
            assert "BB will wake this thread when the workflow finishes" in receipt["report"],receipt
            assert "archive was confirmed and the checkout released, or what’s holding it" in receipt["report"],receipt
            assert receipt["preview"]==f'::workflow-preview{{run="{run_id}"}}',receipt
            assert not parent_event("parent-report",notification=run_id)
        original=history_for(workflow)[0]
        assert "brief" not in original["args"] and original["sourceHash"]==hashlib.sha256(source.encode()).hexdigest()
        runs=bb("workflows","list",context=ctx)
        if selection_case:
            assert {row["id"] for row in runs}=={workflow,probe},runs
            assert fixture_dispatches(root)[0]["script"]==source
            bb("workflows","validate","--script",source,context=ctx)
            finished=until(lambda:(rows if (rows:=history_for(workflow))[0]["status"]=="succeeded" else None),120)
            calls=[row for row in finished if row["type"]=="call"]
            assert [call["phase"] for call in calls]==["Review","Apply","Verify","Archive"]
            for call in calls:
                check_execution(call,worker_selection(MIXED_PROVIDER if call["phase"]=="Verify" else WORKER_PROVIDER))
            second_dir=root/"second-project"
            second_dir.mkdir()
            second=bb("project","create","--name","Second Loop project","--root",str(second_dir),"--machine",m["id"])
            second_id=second.get("project",second)["id"]
            second_ctx={"BB_PROJECT_ID":second_id}
            override=worker_selection(UNKNOWN_PROVIDER)
            assert rpc(bb,root,"readSettings",context=second_ctx)=={"all":{"Verify":worker_selection(MIXED_PROVIDER)},"projects":{}}
            # A project override is saved for the second project only; All projects is unchanged.
            save_preference(second_ctx,second_id,"Verify",override)
            settings=rpc(bb,root,"readSettings",context=second_ctx)
            assert settings=={"all":{"Verify":worker_selection(MIXED_PROVIDER)},"projects":{second_id:{"Verify":override}}},settings
            # The server accepts every project the Scope list offers, personal projects included.
            personal=next(row for row in bb("project","list","--include-personal") if row["kind"]=="personal")
            save_preference(base,personal["id"],"Verify",override)
            settings=rpc(bb,root,"readSettings",context=base)
            assert settings["projects"]=={second_id:{"Verify":override},personal["id"]:{"Verify":override}},settings
            for scope in (second_id,personal["id"],None): save_preference(base,scope,"Verify",None)
            assert rpc(bb,root,"readSettings",context=base)=={"all":{},"projects":{}}
            print(json.dumps(dict(case=case,workflow=workflow,selected={row["phase"]:row["resolvedProvider"] for row in calls})))
            return
        assert [row["id"] for row in runs]==[workflow], runs
        if case=="verify-only":
            assert original["args"]["phaseModels"]["Verify"]==worker_selection(MIXED_PROVIDER)
            save_preference(base,None,"Verify",None)
        if lifecycle:
            receipt=until(lambda:parent_event("parent-receipt",command="start",workflowId=workflow))
            assert_active_after_receipt(receipt)
            dispatch,=fixture_dispatches(root)
            assert dispatch["args"]==original["args"] and dispatch["script"]==source
        if case == "fresh":
            def progress_count(phase):
                rows=bb("thread","log",parent,"--limit","250",context=ctx)
                chat="".join(row["data"]["delta"] for row in rows if row["type"]=="item/agentMessage/delta")
                return chat.count(f"Workflow {workflow} is running ({phase}).")
            bb("thread","tell",parent,"How’s it going?",context=ctx)
            until(lambda:progress_count("Review") == 1)
            bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
            assert history_for(workflow)[0]["status"]=="running"
            assert progress_count("Review") == 1
            bb("thread","tell",parent,"Send ongoing updates in chat while the run is active.",context=ctx)
            until(lambda:progress_count("Review") == 2)
            assert bb("thread","show",parent,context=ctx)["thread"]["status"]=="active"
        if case in ("fresh", "verify-settlement"):
            (root/"pause-first").unlink()
        if case == "fresh":
            until(lambda:progress_count("Archive") == 1)
            assert history_for(workflow)[0]["status"]=="running"
            assert bb("thread","show",parent,context=ctx)["thread"]["status"]=="active"
        predecessor_worker=None
        if case == "recovery":
            sibling=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                       "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","LOOP_FIXTURE_SIBLING",context=base)
            sibling_ctx={**base,"BB_THREAD_ID":sibling.get("thread",sibling)["id"]}
            try: bb("openspec-loop","stop",submission["handoff"],context=sibling_ctx)
            except RuntimeError as exc: assert "owning parent" in str(exc)
            else: raise AssertionError("Sibling controlled a Loop handoff")
            bb("workflows","stop",workflow,context=sibling_ctx)
            (root/"pause-first").unlink()
            assert bb("openspec-loop","status",submission["handoff"],context=ctx)["state"]=="cancelled"
            cancelled=until(lambda:parent_event("parent-report",notification=workflow,stockStatus="cancelled"))
            review=calls_for(workflow)[0]
            predecessor_worker=(workflow,review["id"],review["childThreadId"])
            bb("thread","wait",review["childThreadId"],"--status","idle","--timeout","30s",context=ctx)
            bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
            (root/"direct-resume").write_text(original["args"]["attempt"])
            separate=bb("workflows","run","--script",source,"--args",json.dumps(original["args"]),
                        "--resume",workflow,context=sibling_ctx)["runId"]
            until(lambda:any(e["action"]=="separate-denied" for e in events(root)))
            assert not any(e["action"]=="cleared" and e.get("runId")==separate for e in events(root))
            (root/"direct-resume").unlink()
            previous=workflow
            (root/"pause-first").touch()
            bb("thread","tell",parent,"LOOP_FIXTURE_RESUME",context=ctx)
            receipt=until(lambda:parent_event("parent-receipt",command="resume"))
            workflow=receipt["workflowId"]
            assert workflow!=previous
            assert_active_after_receipt(receipt)
            resumed=history_for(workflow)[0]
            assert resumed["resumedFromRunId"]==previous and "brief" not in resumed["args"]
            assert resumed["args"]["attempt"]!=original["args"]["attempt"]
            _,resume=fixture_dispatches(root)
            assert resume["predecessor"]==previous and resume["args"]==resumed["args"] and resume["script"]==source
            bb("thread","tell",parent,cancelled["notice"],context=ctx)
            until(lambda:parent_event("parent-unmatched",notification=previous))
            (root/"pause-first").unlink()

        def settle_earlier_failure(run_id):
            # The retry's refusal is the failed Verify the cases inspect. Settle the first refused worker so
            # the retry's worker is the only unsettled one. Its recorded terminal failure settles it with no extra turn.
            earlier=calls_for(run_id)[-2]
            assert earlier["phase"]=="Verify" and earlier["status"]=="failed", earlier
            first=earlier["childThreadId"]
            until(lambda:bb("thread","show",first,context=ctx)["thread"]["archivedAt"])

        def stored():
            database=root/"instance/plugins/openspec-loop/data.db"
            with contextlib.closing(sqlite3.connect(database.as_uri()+"?mode=ro", uri=True)) as db:
                record=json.loads(db.execute("SELECT body FROM workflow_handoffs WHERE id=?", (submission["handoff"],)).fetchone()[0])
                hold=db.execute("SELECT handoff,intent FROM workflow_archive_holds WHERE host=? AND root=?",
                                (record["hostId"], str(checkout))).fetchone()
            return record, hold

        if interrupted:
            interrupted_trial(case, bb, root, ctx, parent, submission, workflow, checkout, stored, history_for, calls_for, parent_event)
            return
        def verify_status():
            return bb("openspec-loop","status",submission["handoff"],context=ctx)

        def saved_result(call):
            # A full run's stock result is only Loop's receipt. The accepted verdict is in Loop's record.
            if "receipt" not in (call["result"] or {}): return call["result"]
            assert re.fullmatch(r"loop-rc-v1:[0-9a-f]{64}",call["result"]["receipt"]),call["result"]
            return next(a for a in stored()[0]["acceptances"] if a["call"]==call["id"])["result"]
        def inspect_recovery():
            before=stored(), fixture_dispatches(root)
            status=verify_status()
            assert verify_status()==status
            assert (stored(), fixture_dispatches(root))==before
            assert status["checkoutReleased"] is False
            assert status.get("missingExitException")==before[0][0].get("missingExitException")
            return status

        def run_recovery_command(command):
            executable,*argv=shlex.split(command)
            assert executable=="bb"
            return subprocess.run([NODE,CLI,*argv],cwd=checkout,env={**env,**ctx},
                                  capture_output=True,text=True,timeout=55)

        if case in ("verify-only", "verify-fallback"):
            report=until(lambda:parent_event("parent-report",notification=workflow,stockStatus="failed"),120)
            settle_earlier_failure(workflow)
            failed=calls_for(workflow)[-1]
            worker=failed["childThreadId"]
            original_failure=history_for(workflow)[0]
            assert failed["phase"]=="Verify" and failed["status"]=="failed" and report["checkoutReleased"] is False
            assert report["providerCause"]=="Fixture Verify provider refused the prompt"
            accepted=stored()[0]["latest"]
            assert accepted["phase"]=="Apply" and accepted["result"]==saved_result(calls_for(workflow)[-3])
            until(lambda:bb("thread","show",worker,context=ctx)["thread"]["archivedAt"])
            args=("openspec-loop","resume",submission["handoff"])
            saved=stored()
            settled=inspect_recovery()
            assert not settled.get("settlement")
            assert settled["stockError"]==original_failure["error"] and settled["callError"]==failed["error"]
            strict=settled["recovery"]
            assert strict["kind"]=="verify-only" and strict["apply"]==accepted
            assert strict["checkpoint"]["fingerprint"]==accepted["fingerprint"]
            assert strict["command"]==f'bb openspec-loop resume {submission["handoff"]} --verify-only --json'
            assert stored()==saved and len(fixture_dispatches(root))==1
            if case=="verify-fallback":
                (checkout/"greeting.txt").write_text("Owner edit after Apply\n")
                recovery=inspect_recovery()["recovery"]
                assert recovery["kind"]=="blocked" and "command" not in recovery, recovery
                assert "Checkout differs" in recovery["blocker"] and "Use ordinary resume" in recovery["blocker"], recovery
                blocked=plugin_route(url,ctx,(*args[1:],"--verify-only"),plugin="openspec-loop")
                assert blocked["exitCode"]==1 and "Checkout differs" in blocked["stdout"],blocked
                assert stored()==saved and len(fixture_dispatches(root))==1
                continued=bb(*args,context=ctx)
                expected=["Review","Apply","Verify","Archive"]
            else:
                result=run_recovery_command(strict["command"])
                assert result.returncode==0, result
                continued=json.loads(result.stdout)
                expected=["Verify","Archive"]
            successor=continued["workflowId"]
            assert successor!=workflow and continued["attempt"]!=accepted["attempt"]
            completed=until(lambda:parent_event("parent-report",notification=successor,disposition="confirmed-archive"),120)
            record,hold=stored()
            assert completed["checkoutReleased"] is True and hold is None and record["closed"]
            assert not record.get("missingExitException")
            assert inventory(specs)==record["intent"]["expected"] and record["intent"]["baseline"]==baseline
            assert not change.exists() and Path(completed["outcome"]["archive"]).is_dir()
            assert [(call["phase"],call["source"]) for call in calls_for(successor)]==[(phase,"live") for phase in expected]
            run=history_for(successor)[0]
            assert run["resumedFromRunId"]==workflow
            assert run["args"]["prior"]==accepted["result"]
            assert calls_for(successor)[-2]["result"]["kind"]=="clean"
            if case=="verify-only":
                assert run["args"]["verifyCheckpoint"]["fingerprint"]==accepted["fingerprint"]
                assert run["args"]["phaseModels"]==original["args"]["phaseModels"]
                check_execution(failed,worker_selection(MIXED_PROVIDER))
                check_execution(calls_for(successor)[0],worker_selection(MIXED_PROVIDER))
                check_execution(calls_for(successor)[1],worker_selection())
            current=calls_for(workflow)[-1]
            fields=("id","childThreadId","phase","source","status","result","error","finishedAt")
            assert {key:current[key] for key in fields}=={key:failed[key] for key in fields}
            current_run=history_for(workflow)[0]
            fields=("id","phase","status","result","error","sourceHash","args","resumedFromRunId")
            assert {key:current_run[key] for key in fields}=={key:original_failure[key] for key in fields}
            assert sum(e["action"]=="native-invocation" for e in events(root))==1
            assert (checkout/"greeting.txt").read_text()=="Hello\n"
            assert len(fixture_dispatches(root))==2
            write_greeting_plan(root_spec/"changes"/"reuse-checkout","Reuse greeting","reuse")
            reused=bb("openspec-loop","start","reuse-checkout",context=ctx)
            assert reused["workflowId"] and reused["handoff"]!=submission["handoff"]
            reuse_started=time.monotonic()
            try:
                # The full delivery gets the same wait as the shorter successor.
                reuse=until(lambda:parent_event("parent-report",notification=reused["workflowId"]),120)
                assert reuse["disposition"]=="confirmed-archive" and reuse["checkoutReleased"] is True,reuse
            except (RuntimeError,AssertionError):
                # Capture status while the disposable BB is still reachable.
                try:
                    status=bb("openspec-loop","status",reused["handoff"],context=ctx)
                except (RuntimeError,subprocess.TimeoutExpired) as error:
                    status={"statusError":str(error)}
                (root/"reused-status.json").write_text(json.dumps(status,indent=1))
                raise
            print(json.dumps(dict(case=case,predecessor=workflow,successor=successor,phases=expected,
                                  disposition=completed["disposition"],nativeArchives=1,bothHoldsReleased=True,
                                  checkoutReused=True,reusedDisposition=reuse["disposition"],
                                  reusedCheckoutReleased=reuse["checkoutReleased"],
                                  reusedWaitSeconds=round(time.monotonic()-reuse_started,2),
                                  originalFailurePreserved=True)))
            return

        if case=="missing-exit":
            report=until(lambda:parent_event("parent-report",notification=workflow,stockStatus="failed"),120)
            settle_earlier_failure(workflow)
            failed=calls_for(workflow)[-1]
            worker=failed["childThreadId"]
            assert failed["phase"]=="Verify" and failed["status"]=="failed" and report["checkoutReleased"] is False
            until(lambda:bb("thread","show",worker,context=ctx)["thread"]["archivedAt"])
            with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
                item=add_foreground_item(db,worker,str(checkout))
                seq,environment,turn,session,data=db.execute(
                    "SELECT sequence,environment_id,turn_id,provider_thread_id,data FROM events WHERE id=?",
                    (item,)).fetchone()
                command=json.loads(data)["item"]
                command["status"]="interrupted"
                # The stock retention policy removes usage snapshots without
                # renumbering. Simulate one such pruned row in this fixture.
                for offset, event_type, event_item, scope, turn_id in [
                    (2,"item/completed",command,"turn",turn),
                    (3,"item/backgroundTask/completed",dict(type="backgroundTask",id="linked-"+item,
                        taskType="local_bash",description="Fixture interrupted command",status="interrupted",
                        taskStatus="stopped",familyId="fixture-exec",parentToolCallId=item,
                        skipTranscript=False,foreground=True,stoppable=True),"thread",None),
                ]:
                    db.execute("""INSERT INTO events
                        (id,thread_id,environment_id,scope_kind,turn_id,provider_thread_id,sequence,type,item_id,item_kind,data,created_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (item+str(offset),worker,environment,scope,turn_id,session,seq+offset,event_type,event_item["id"],
                         event_item["type"],json.dumps(dict(providerThreadId=session,item=event_item)),int(time.time()*1000)))
                db.commit()
            approval=("I accept the residual risk for the fixture command. Its exit is unrecorded. "
                      "The known listener was stopped. That observation does not attest descendant termination.")
            resume_args=("openspec-loop","resume",submission["handoff"],"--verify-only","--failed-run",workflow,
                         "--accept-missing-exit",item,"--risk-acceptance",approval)
            def refuse(args, message):
                result=plugin_route(url,ctx,args[1:],plugin="openspec-loop")
                assert result["exitCode"]==1 and message in result["stdout"], result
            # The archived failed worker settles on its own, so the injected foreground command is the only blocker.
            refuse(resume_args[:3],"Unsettled foreground operation")
            refuse(resume_args[:4],"Unsettled foreground operation")
            refuse((*resume_args[:5],"unrelated-run",*resume_args[6:]),"current failed run")
            refuse((*resume_args[:-3],"unrelated-command",*resume_args[-2:]),"no exact interrupted local execution")
            # A missing dispatch or acceptance differs from a pruned snapshot.
            with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
                fields=("id","thread_id","environment_id","scope_kind","turn_id","provider_thread_id",
                        "sequence","type","item_id","item_kind","data","created_at")
                columns=",".join(fields)
                for event_type,diagnostic in [("turn/input/accepted","Missing accepted request"),
                                              ("client/turn/requested","Conflicting acceptance")]:
                    evidence,=db.execute(f"SELECT {columns} FROM events WHERE thread_id=? AND type=?",
                                         (worker,event_type)).fetchall()
                    db.execute("DELETE FROM events WHERE id=?",(evidence[0],))
                    db.commit()
                    try:
                        refuse(resume_args,diagnostic)
                    finally:
                        placeholders=",".join("?" for _ in fields)
                        db.execute(f"INSERT INTO events ({columns}) VALUES ({placeholders})",evidence)
                        db.commit()
            stock_background_event(root,worker,"late-task","Fixture known writer",task_type="local_bash")
            active=inspect_recovery()
            assert active["recovery"]["kind"]=="blocked" and "command" not in active["recovery"], active
            assert all(value in active["recovery"]["blocker"] for value in [
                workflow, failed["id"], worker, "late-task", "Fixture known writer"]),active
            assert active["stockError"]==report["stockError"] and active["callError"]==failed["error"]
            refuse(resume_args,"Fixture known writer")
            stock_background_event(root,worker,"late-task","Fixture known writer",completed=True,task_type="local_bash")
            conflict=checkout/"unexpected.txt"
            conflict.write_text("changed after Apply")
            refuse(resume_args,"Checkout differs")
            conflict.unlink()
            settled=inspect_recovery()
            candidate=settled["recovery"]
            assert candidate["kind"]=="missing-exit" and candidate["command"].endswith("--risk-acceptance ''"), candidate
            assert settled["stockError"]==report["stockError"] and settled["callError"]==failed["error"]
            witness=candidate["witness"]
            assert [witness[key] for key in ("run","call","worker","host","command","execFamily")]==[
                workflow,failed["id"],worker,stored()[0]["hostId"],item,"fixture-exec"],witness
            assert [witness["observations"][key] for key in ("commandLine","cwd","linkedTask")]==[
                command["command"],str(checkout),"linked-"+item],witness
            assert "full process family or the end of write activity" in witness["limits"], witness
            assert "your own explicit risk-acceptance rationale" in candidate["instruction"]
            assert "acceptedAt" not in witness and "riskAcceptance" not in witness
            before_template=stored(), fixture_dispatches(root)
            result=run_recovery_command(candidate["command"])
            assert result.returncode==1 and "risk-acceptance" in (result.stdout+result.stderr), result
            assert (stored(), fixture_dispatches(root))==before_template
            assert len(bb("workflows","list",context=ctx))==1 and not stored()[0].get("missingExitException")
            continued=bb(*resume_args,context=ctx)
            successor=continued["workflowId"]
            audit=continued["missingExitException"]
            assert continued["handoff"]==submission["handoff"] and successor!=workflow
            initial_replay=bb(*resume_args,context=ctx)
            assert initial_replay["workflowId"]==successor and initial_replay["missingExitException"]==audit
            completed=until(lambda:parent_event("parent-report",notification=successor,disposition="confirmed-archive"),120)
            assert completed["checkoutReleased"] is True
            assert [(call["phase"],call["source"]) for call in calls_for(successor)]==[("Verify","live"),("Archive","live")]
            assert history_for(successor)[0]["resumedFromRunId"]==workflow
            current=calls_for(workflow)[-1]
            fields=("id","childThreadId","phase","status","result","error","finishedAt")
            assert {key:current[key] for key in fields}=={key:failed[key] for key in fields}
            released=stored()
            bb("plugin","disable","openspec-loop")
            bb("plugin","enable","openspec-loop")
            receipt=bb(*resume_args,context=ctx)
            exception=receipt["missingExitException"]
            status=bb("openspec-loop","status",submission["handoff"],context=ctx)
            assert exception==audit==status["missingExitException"]==stored()[0]["missingExitException"]
            assert "recovery" not in status and "recovery" not in receipt
            assert receipt["submit"] is False and receipt["attempt"]==continued["attempt"] and stored()==released
            assert released[0]["closed"] and released[1] is None
            assert exception["recordedExitCode"] is None and exception["riskAcceptance"]==approval
            assert exception["run"]==workflow and exception["command"]==item and exception["worker"]==worker
            assert exception["observations"]["cwd"]==str(checkout) and exception["observations"]["commandLine"]==command["command"]
            assert exception["observations"]["linkedTask"]=="linked-"+item and "full process family" in exception["limits"]
            with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
                original_completion=json.loads(db.execute("SELECT data FROM events WHERE id=?",(item+"2",)).fetchone()[0])
                assert original_completion["item"]==command and "exitCode" not in command
            assert receipt["checkoutReleased"] and len(bb("workflows","list",context=ctx))==2
            assert len(fixture_dispatches(root))==2
            assert sum(e["action"]=="native-invocation" for e in events(root))==1
            assert inventory(specs)==released[0]["intent"]["expected"] and released[0]["intent"]["baseline"]==baseline
            assert not change.exists() and Path(completed["outcome"]["archive"]).is_dir()
            print(json.dumps(dict(case=case,predecessor=workflow,successor=successor,checkoutReleased=True,
                                  missingExitRemains=True,replayed=True,retainedSequenceGap=True,
                                  missingDispatchHeld=True,missingAcceptanceHeld=True,reload=True,
                                  bothHoldsReleased=True,originalFailurePreserved=True)))
            return

        if case=="verify-settlement":
            report=until(lambda:parent_event("parent-report",notification=workflow,stockStatus="failed"),120)
            settle_earlier_failure(workflow)
            run_row=history_for(workflow)[0]
            failed=calls_for(workflow)[-1]
            worker=failed["childThreadId"]
            def same_failed_call():
                current=calls_for(run_row["id"])[-1]
                fields=("id","childThreadId","status","result","error","finishedAt")
                assert {key:current[key] for key in fields}=={key:failed[key] for key in fields}, {
                    key:(failed[key],current[key]) for key in failed if failed[key]!=current.get(key)}
            assert failed["phase"]=="Verify" and failed["status"]=="failed" and failed["result"] is None
            assert report["stockError"]==run_row["error"] and report["callError"]==failed["error"]
            assert report["providerCause"]=="Fixture Verify provider refused the prompt",report
            record,hold=stored()
            assert hold is None and record["latest"]["phase"]=="Apply" and not record.get("assessed")
            apply_call=next(call for call in calls_for(workflow) if call["phase"]=="Apply")
            apply_worker=apply_call["childThreadId"]
            assert apply_call["repairAttempts"]==1 and saved_result(apply_call)==record["latest"]["result"]
            assert any(row["action"]=="in-turn-repair-rejected" and row["thread"]==apply_worker for row in events(root))
            with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
                timestamps=db.execute("""SELECT type,created_at FROM events WHERE thread_id=?
                    AND type IN ('client/turn/requested','turn/input/accepted','turn/completed')
                    ORDER BY sequence""",(apply_worker,)).fetchall()
            assert [kind for kind,_ in timestamps]==["client/turn/requested","turn/input/accepted","turn/completed"],timestamps
            assert timestamps[1][1]<apply_call["lastActivityAt"]<=apply_call["finishedAt"]<timestamps[2][1],(timestamps,apply_call)
            def refuse(*details, check_claim=True, command="resume"):
                try:
                    bb("openspec-loop",command,submission["handoff"],context=ctx)
                except RuntimeError as error:
                    assert all(value in str(error) for value in (workflow,failed["id"],worker,*details)),error
                else:
                    raise AssertionError(f"{command} passed with unsettled Verify work")
                assert stored()==(record,hold) and len(fixture_dispatches(root))==1
                if check_claim:
                    assert_checkout_held(bb,ctx)
            def worker_state():
                return bb("thread","show",worker,context=ctx)["thread"]
            original_worker=until(lambda:(value if (value:=worker_state())["archivedAt"] else None))
            assert (original_worker["status"],original_worker["runtime"]["displayStatus"])==("error","error")
            # The archived failure settles from its recorded terminal failure, with no extra turn and
            # before and after a stock stop receipt.
            def assert_settled():
                status=inspect_recovery()
                assert not status.get("settlement") and status["recovery"]["kind"]=="verify-only", status
                assert stored()==(record,hold) and len(fixture_dispatches(root))==1
            assert_settled()
            receipt=bb("thread","stop",worker,context=ctx)
            assert receipt
            assert_settled()
            # Explicit setup for the probes below, which need a live idle worker with a successful latest request.
            bb("thread","unarchive",worker,context=ctx)
            def stock_pages():
                pages=[]
                after=0
                while True:
                    with urlopen(f"{url}/api/v1/threads/{worker}/events?afterSeq={after}&order=asc&limit=5",timeout=10) as response:
                        page=json.load(response)
                    assert len(page)<=5,page
                    for row in page:
                        assert row["seq"]>after,row
                        after=row["seq"]
                        pages.append(row)
                    if len(page)<5: return pages
            def live_deltas(count):
                page=stock_pages()
                return page if sum(row["type"]=="item/agentMessage/delta" for row in page)>=count else None
            pause_probe=root/"pause-retention-probe"
            pause_probe.write_text("first")
            try:
                bb("thread","tell",worker,"Controlled settlement fixture no-op",context=ctx)
                until(lambda:live_deltas(1))
                pause_probe.write_text("second")
                before_prune=until(lambda:live_deltas(2))
            finally:
                pause_probe.unlink()
            bb("thread","wait",worker,"--status","idle","--timeout","30s",context=ctx)
            bb("thread","archive",worker,context=ctx)
            assert (worker_state()["status"],worker_state()["runtime"]["displayStatus"])==("idle","idle")
            same_failed_call()
            removable={row["seq"] for row in before_prune if row["type"]=="item/agentMessage/delta"}
            def pruned_history():
                page=stock_pages()
                removed=removable-{row["seq"] for row in page}
                return (page,removed) if removed else None
            after_prune,removed=until(pruned_history,90)
            assert all(seq<after_prune[-1]["seq"] for seq in removed)
            before_sequences={row["id"]:row["seq"] for row in before_prune}
            assert all(row["seq"]==before_sequences[row["id"]] for row in after_prune if row["id"] in before_sequences)
            witnesses={"client/turn/requested","turn/input/accepted","turn/started","turn/completed",
                       "item/started","item/completed"}
            assert all(row in after_prune for row in before_prune if row["type"] in witnesses)
            operations=[row for row in after_prune if row["type"] in ("item/started","item/completed")
                        and row["data"]["item"]["type"]=="toolCall"]
            started,completed=[event for event in operations
                               if event["data"]["item"]["presentation"]["title"]=="Check fixture evidence"]
            assert started["type"]=="item/started" and completed["type"]=="item/completed"
            assert started["scope"]==completed["scope"] and started["data"]["item"]["id"]==completed["data"]["item"]["id"]
            assert completed["data"]["item"]["status"]=="completed"
            retained=retained_worker_events(root,worker)
            spawn,manual=[data for _,kind,data,_ in retained if kind=="client/turn/requested"]
            assert (spawn["source"],spawn["originPluginId"],spawn["target"]["kind"])==("spawn","workflows","thread-start")
            assert manual["requestId"]!=spawn["requestId"] and manual.get("originPluginId")!="workflows"
            for request, outcome in ((spawn,"failed"),(manual,"completed")):
                (accepted,turn),=[(data,turn) for _,kind,data,turn in retained
                                  if kind=="turn/input/accepted" and data["clientRequestId"]==request["requestId"]]
                start,finish=[data for _,kind,data,event_turn in retained if event_turn==turn and kind in ("turn/started","turn/completed")]
                assert start["providerThreadId"]==accepted["providerThreadId"]==finish["providerThreadId"]
                assert finish["status"]==outcome
            retry=bb("provider-retry","explain",worker,context=ctx)["diagnostic"]
            assert retry["requestId"]==spawn["requestId"] and retry["decision"]["kind"]=="decline"
            pause=root/"pause-after-task-read"
            pause.write_text(worker)
            task_id="late-verify-local-bash"
            description="Verify background work after the task read"
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending=pool.submit(refuse,"Unsettled background tasks",task_id)
                try:
                    ready=root/(pause.name+".ready")
                    until(ready.exists)
                    assert json.loads(ready.read_text())==[]
                    stock_background_event(root,worker,task_id,description,task_type="local_bash")
                    task,=bb("thread","background-tasks","list",worker,context=ctx)["backgroundTasks"]
                    assert (task["itemId"],task["taskType"])==(task_id,"local_bash")
                    assert worker_state()["status"]=="idle"
                finally:
                    pause.unlink()
                pending.result()
            stock_background_event(root,worker,task_id,description,completed=True,task_type="local_bash")
            # Add activity on an earlier phase worker and on the idle failed worker.
            older=calls_for(workflow)[0]
            with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
                foreground=add_foreground_item(db,worker)
                db.commit()
                try:
                    refuse("Unsettled foreground operation",foreground)
                finally:
                    db.execute("DELETE FROM events WHERE id=?",(foreground,))
                    db.commit()
                earlier=add_foreground_item(db,older["childThreadId"])
                db.commit()
                try:
                    try:
                        bb("openspec-loop","resume",submission["handoff"],context=ctx)
                    except RuntimeError as error:
                        assert all(value in str(error) for value in (workflow,older["id"],older["childThreadId"],earlier)),error
                    else:
                        raise AssertionError("Resume passed with earlier worker activity")
                    assert stored()==(record,hold) and len(fixture_dispatches(root))==1
                    assert_checkout_held(bb,ctx)
                finally:
                    db.execute("DELETE FROM events WHERE id=?",(earlier,))
                    db.commit()
            # Stock may choose an already idle worker for restart continuation
            # from a stopped job and its successful latest request.
            with urlopen(url+"/api/v1/system/config",timeout=10) as response:
                settings=json.load(response)["generalSettings"]
            settings["resumeThreadsAfterRestart"]=True
            request=Request(url+"/api/v1/settings/general",method="PUT",
                data=json.dumps(settings).encode(),headers={"Content-Type":"application/json"})
            with urlopen(request,timeout=10) as response:
                assert json.load(response)["resumeThreadsAfterRestart"] is True
            bb("thread","unarchive",worker,context=ctx)
            stock_background_event(root,worker,"owner-stopped-fixture","Prior fixture job",completed=True,owner_stopped=True)
            # Loop refuses any unarchived worker a restart could resume, so check it while the host is up.
            refuse("Unresolved host-daemon restart continuation")
            # Stock holds the host reconnect until the paused dispatch decides, and abandons it after
            # 10 seconds. Only archive inside the pause, so the server rechecks the worker on release.
            pause=root/"pause-restart-dispatch"
            pause.write_text(worker)
            try:
                daemon_services.close()
                launch_daemon("daemon-restarted.log")
                until((root/(pause.name+".ready")).exists,45)
                assert (worker_state()["status"],worker_state()["runtime"]["displayStatus"])==("idle","idle")
                bb("thread","archive",worker,context=ctx)
            finally:
                pause.unlink()
            until(instance.connected_machine)
            def restart_refused():
                log=root/"instance/logs/server.1.log"
                if log.exists():
                    return any(worker in line and "Could not queue a resume" in line and
                               "archived" in line.lower() for line in log.read_text().splitlines())
            until(restart_refused)
            assert [
                data["requestId"] for _,kind,data,_ in retained_worker_events(root,worker)
                if kind=="client/turn/requested"
            ]==[spawn["requestId"],manual["requestId"]]
            # Omit only the exact acceptance in this control. The positive case below uses stock pruning alone.
            clean_pages=stock_pages()
            acceptance,=[row for row in clean_pages if row["type"]=="turn/input/accepted"
                         and row["data"]["clientRequestId"]==spawn["requestId"]]
            design=change/"design.md"
            original_design=design.read_bytes()
            with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
                saved=db.execute("SELECT * FROM events WHERE thread_id=? AND sequence=?",
                                 (worker,acceptance["seq"])).fetchone()
                assert saved is not None
                db.execute("DELETE FROM events WHERE thread_id=? AND sequence=?",(worker,acceptance["seq"]))
                db.commit()
                try:
                    design.write_bytes(original_design+b"\nOwner draft while settlement is pending.\n")
                    assert stock_pages()==[row for row in clean_pages if row!=acceptance]
                    refuse("Missing accepted request")
                    refuse("Missing accepted request",command="close")
                finally:
                    design.write_bytes(original_design)
                    db.execute("INSERT INTO events VALUES ("+",".join("?" for _ in saved)+")",saved)
                    db.commit()
            assert stock_pages()==clean_pages
            print(json.dumps(dict(case="verify-settlement-retention",worker=worker,prunedSequences=sorted(removed),
                                  missingAcceptanceHeldResume=True,missingAcceptanceHeldRelease=True)))
            previous=workflow
            (checkout/"greeting.txt").write_text("Owner edit after Apply\n")
            resumed=bb("openspec-loop","resume",submission["handoff"],context=ctx)
            workflow=resumed["workflowId"]
            assert workflow!=previous
            same_failed_call()
            assert len(fixture_dispatches(root))==2
            assert history_for(workflow)[0]["resumedFromRunId"]==previous
            until(lambda:any(e.get("stage")=="Verify" and e.get("runId")==workflow and e["action"]=="cleared" for e in events(root)))

        if case in ("apply-drift","apply-drift-limit"):
            limit=case=="apply-drift-limit"
            def final_drift_report():
                for event in events(root):
                    if event["action"] != "parent-report" or event.get("thread") != parent:
                        continue
                    if event.get("stockStatus") in ("failed", "cancelled"):
                        raise AssertionError(event.get("stockError") or event)
                    decision=event.get("decision") or {}
                    if limit and decision.get("planRevision") and not decision.get("answer"):
                        return event
                    if not limit and event.get("disposition") == "confirmed-archive" and event.get("checkoutReleased"):
                        return event
                return None
            report=until(final_drift_report,180)
            runs=bb("workflows","list","--limit","50",context=ctx)
            ordered=sorted(runs,key=lambda run:run["createdAt"])
            assert ordered[0]["id"]==workflow
            assert all(child.get("resumedFromRunId")==parent_run["id"]
                       for parent_run,child in zip(ordered,ordered[1:])),ordered
            calls=[calls_for(run["id"]) for run in ordered]
            assert all(len(batch)==1 for batch in calls[1:]),calls
            phases=[call["phase"] for batch in calls for call in batch]
            record,_=stored()
            drift_events=[event for event in events(root) if event["action"] in ("apply-drift","apply-restored")]
            assert len(drift_events)==(6 if limit else 2),drift_events
            # The full run relays Loop's compact receipt, whose typed fields carry the block and its reroute.
            first=[event["verdict"].get("workflowResult",event["verdict"]) for event in drift_events if event["runId"]==workflow]
            assert len(first)==2 and all(v["kind"]=="blocked" and v.get("reroute")=="revise" for v in first),first
            decision=record["decision"]
            if limit:
                # Past two automatic revisions the plan change is an owner decision that lists the earlier ones.
                assert phases==["Review","Apply","Revise","Review","Apply","Revise","Review","Apply"],phases
                assert record["autoRevisions"]==2 and decision["planRevision"] is True,record
                assert "answer" not in decision and "automatic" not in decision,decision
                assert "Earlier automatic revisions" in decision["evidence"],decision
                for run,batch in zip(ordered[1:],calls[1:]):
                    if batch[0]["phase"] != "Apply":
                        continue
                    receipts=[event["verdict"]["workflowResult"] for event in drift_events if event["runId"]==run["id"]]
                    assert len(receipts)==2 and all(set(r)=={"receipt"} and re.fullmatch(
                        r"loop-ack-v1:[0-9a-f]{64}",r["receipt"]) for r in receipts),receipts
                    assert receipts[-1]==batch[0]["result"],batch
                blocked=record["latest"]["result"]
                assert blocked["kind"]=="blocked" and "reroute" not in blocked,blocked
                assert report["runResult"]==calls[-1][0]["result"],report
                assert (change/"tasks.md").read_bytes()==b"- [ ] Create greeting.txt\n"
            else:
                # The revised plan passes independent Review before delivery and verified archive.
                assert phases==["Review","Apply","Revise","Review","Apply","Verify","Archive"],phases
                assert record["autoRevisions"]==1 and decision["automatic"] is True and decision["answer"],record
                assert record["reviewedDecision"]==decision["id"]==record["revisedDecision"],record
                status=bb("openspec-loop","status",submission["handoff"],context=ctx)
                assert not status.get("decision") and [step["kind"] for step in status["automaticSteps"]]==["plan-revision"],status
                assert record["latest"]["phase"]=="Verify" and record["latest"]["result"]["kind"]=="clean",record["latest"]
            print(json.dumps(dict(case=case, phases=phases, autoRevisions=record["autoRevisions"])))
            return

        if case.startswith("close-"):
            until(lambda:any(e.get("notification")==workflow for e in events(root)),120)
            record, hold=stored()
            assert hold is None and not record.get("intent")
            phase="Apply" if case=="close-apply" else "Archive"
            if phase=="Archive":
                assert record["assessed"] and record["latest"]["phase"]=="Verify"
                subprocess.run(["openspec","archive","show-greeting","--yes","--json"],env=env,cwd=checkout,check=True,capture_output=True)
                assert not change.exists()
            else:
                assert record["decision"]["question"]=="Which authentication method?"
                assert "answer" not in record["decision"] and (checkout/"partial.txt").exists()
            write_greeting_plan(root_spec/"changes"/"next-change","Next greeting","next")
            before=inventory(checkout)
            if stale:
                other=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                         "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","Ready",context=base)
                other_id=other.get("thread",other)["id"]
                bb("thread","wait",other_id,"--status","idle","--timeout","30s",context=base)
                other_ctx={**base,"BB_THREAD_ID":other_id}
                def cli(*argv, context):
                    return subprocess.run([CLI,*argv,"--json"],cwd=checkout,env={**env,**context},
                                          capture_output=True,text=True,timeout=120)
                # While the owner exists and Workflows knows the run, the claim holds.
                refused=cli("openspec-loop","start","next-change",context=other_ctx)
                assert refused.returncode and "is claimed by" in refused.stdout+refused.stderr,refused
                assert stored()[0].get("closed") is None
                # A second run of the same owner stays non-terminal: its worker holds its turn open.
                (root/"hold-worker").touch()
                held_script='export const meta = { name: "held-run", description: "Hold a worker" };\n'+\
                    'return await agent("LOOP_FIXTURE_HOLD");'
                held=bb("workflows","run","--script",held_script,context=ctx)["runId"]
                held_rows=until(lambda:(rows if (rows:=history_for(held)) and any(r["type"]=="call" for r in rows) else None),90)
                bb("thread","delete",parent,"--yes","--confirm-child-threads",context=base)
                # Deleting the owner ends the non-terminal run at once (stock records cancelled or failed) and it stays terminal, so it dispatches nothing more.
                def held_state():
                    out=cli("workflows","history",held,"--limit","100",context=other_ctx)
                    rows=[json.loads(line) for line in out.stdout.splitlines()] if out.returncode==0 else []
                    return rows[0]["status"],[r.get("status") for r in rows if r["type"]=="call"]
                until(lambda:held_state()[0] in ("cancelled","failed"),120)
                settled=held_state()
                time.sleep(10)
                assert held_state()==settled and settled[0] in ("cancelled","failed") and "running" not in settled[1],settled
                (root/"hold-worker").unlink()
                # Finished runs outlive their deleted owner. A non-terminal run is ended with it (checked above).
                # Workflows answers an unknown run with the exact envelope Loop pins for expiry.
                missing="wfr_00000000-0000-4000-8000-000000000000"
                gone=cli("workflows","history",missing,context=other_ctx)
                assert gone.returncode and json.loads(gone.stdout)["error"]==dict(
                    code="command_failed",message="bb workflows failed: Unknown workflow run "+missing),gone
                new=bb("openspec-loop","start","next-change",context=other_ctx)
                assert new["workflowId"] and new["handoff"]!=submission["handoff"],new
                step,=new["automaticSteps"]
                assert step["kind"]=="stale-release" and step["released"]==submission["handoff"],step
                saved,hold=stored()
                assert saved["closed"] is True and saved["staleRelease"]["by"]==other_id and hold is None,saved
                assert "ownerClosure" not in saved and saved["latest"]==record["latest"]
                assert inventory(checkout)==before
                print(json.dumps(dict(case="stale-release",released=step["released"],reason=step["reason"])))
                return
            key=workflow if phase=="Archive" else submission["handoff"]
            closing=int(time.time()*1000)
            status=bb("openspec-loop","close",key,context=ctx)
            closed=int(time.time()*1000)
            assert status["disposition"]=="owner-closed" and status["stockStatus"]=="succeeded", status
            assert status["checkoutReleased"] is True
            assert status["phase"]==phase and status["ownerClosure"]["callResult"]["kind"]=="blocked"
            assert status["callResult"]["kind"]=="blocked" and status["runPhase"]==phase
            if phase=="Archive":
                assert status["callResult"]==dict(kind="blocked", evidence="Stopped before authorization", checks=[], findings=[])
            saved,hold=stored()
            assert closing<=saved["closedAt"]<=closed,(closing,saved["closedAt"],closed)
            assert saved=={**record,"closed":True,"closedAt":saved["closedAt"],"ownerClosure":status["ownerClosure"]} and hold is None
            assert inventory(checkout)==before
            new=bb("openspec-loop","start","next-change",context=ctx)
            assert new["workflowId"] and new["handoff"]!=submission["handoff"]
            for command in ["status","close","resume"]:
                for key in [workflow,submission["handoff"]]:
                    assert bb("openspec-loop",command,key,context=ctx)==status
            assert inventory(checkout)==before
            print(json.dumps(dict(case=case, disposition=status["disposition"], phase=phase, stock=status["stockStatus"])))
            return

        if case=="archive-dispatch":
            report=until(lambda:parent_event("parent-report",notification=workflow),120)
            run_row=history_for(workflow)[0]
            assert run_row["phase"]=="Archive" and run_row["status"]=="failed",run_row
            assert "unavailable-fixture-model" in run_row["error"] and "not available" in run_row["error"]
            calls=calls_for(workflow)
            assert [call["phase"] for call in calls]==["Review","Apply","Verify"],calls
            verify=calls[-1]
            assert verify["result"]["kind"]=="clean"
            status=bb("openspec-loop","status",workflow,context=ctx)
            assert status["failedDispatch"] is True and status["runResult"] is None
            assert report["workerReport"]=="No Archive worker started"
            for value in (status,report):
                assert value["disposition"]=="pending" and value["stockStatus"]=="failed"
                assert value["runPhase"]=="Archive" and value["stockError"]==run_row["error"]
                assert value["callId"]==verify["id"] and value["callPhase"]=="Verify"
                assert value["callChild"]==verify["childThreadId"] and value["callResult"]==verify["result"]
            record,hold=stored()
            assert hold is None and not record.get("closed") and not record.get("intent")
            print(json.dumps(dict(case=case, error=run_row["error"], lastCall=verify["id"], worker=verify["childThreadId"])))
            return

        until(lambda:any(e["action"]=="live-archive" for e in events(root)),120)
        record, hold=stored()
        intent=record["intent"]
        assert intent["baseline"]==baseline and inventory(specs)==intent["expected"]
        assert not change.exists() and Path(intent["destination"]).is_dir()
        def live_count():
            return sum(e["action"]=="native-invocation" for e in events(root))
        def run_ids():
            return {row["id"] for row in bb("workflows","list",context=ctx)}
        runs_before_reconcile=run_ids()
        native,=(e for e in events(root) if e["action"]=="native-invocation")
        assert native["pid"]==record["nativePid"],(native,record)
        assert hold==(submission["handoff"],intent["id"]) and not record.get("outcome")
        if case == "fresh":
            pending=bb("openspec-loop","resume",submission["handoff"],context=ctx)
            assert pending.get("settlement") and not pending.get("outcome"), pending
            assert pending["checkoutReleased"] is False
            assert pending==bb("openspec-loop","status",submission["handoff"],context=ctx)
            assert stored()==(record,hold) and run_ids()==runs_before_reconcile and live_count()==1
            (root/"pause-observe").unlink()
        if case in ("mode","recovery"):
            (root/"drop-response").unlink()
        if case=="recovery":
            retired=seed_worker_inventory(root,*predecessor_worker)
            run,call,_=predecessor_worker
            (root/"drop-inventory-tail").touch()
            (root/"pause-observe").unlink()
            pending=until(lambda:parent_event("parent-report",notification=workflow))
            assert pending["disposition"]=="pending" and "membership witness" in pending["settlement"],pending
            assert stored()==(record,hold)
            assert_checkout_held(bb,ctx)
            (root/"drop-inventory-tail").unlink()

            def pages():
                return [json.loads(line) for line in (root/"inventory.jsonl").read_text().splitlines()]
            page_start=len(pages())
            pause=root/"pause-after-inventory"
            pause.touch()
            task_id="late-local-workflow"
            description="Prepare predecessor fixture evidence"
            try:
                bb("thread","tell",parent,pending["notice"],context=ctx)
                until((root/"inventory-ready").exists)
                # Live threads are listed and proven first. Archived ones follow on their own pages.
                seen=pages()[page_start:]
                first,tail,rest,witness=[page for page in seen if not page["archived"]]
                assert (first["offset"],first["limit"],len(first["rows"]))==(0,200,200)
                assert tail["offset"]==200 and tail["rows"] and retired not in [row[0] for row in tail["rows"]]
                assert rest["offset"]==200+len(tail["rows"]) and not rest["rows"]
                archived_page,=[page for page in seen if page["archived"] and page["rows"]]
                assert retired in [row[0] for row in archived_page["rows"]]
                quiet=dict(archived_page["rows"])[retired]
                assert witness["limit"]==len(witness["rows"])+1
                assert quiet["activeWorkflowCount"]==quiet["activeBackgroundAgentCount"]==quiet["activeBackgroundCommandCount"]==0
                stock_background_event(root,retired,task_id,description)
                task,=bb("thread","background-tasks","list",retired,context=ctx)["backgroundTasks"]
                assert task["itemId"]==task_id and task["description"]==description and task["taskType"]=="local_workflow"
                worker=bb("thread","show",retired,context=ctx)["thread"]
                assert worker["status"]=="idle" and worker["activeBackgroundAgentCount"]==0,worker
            finally:
                pause.unlink()
            def reported_task():
                return next((e for e in events(root) if e["action"]=="parent-report" and e.get("notification")==workflow
                             and task_id in e.get("settlement","")),None)
            diagnostic=until(reported_task)["settlement"]
            assert all(value in diagnostic for value in (run,call,retired,task_id,description)),diagnostic
            assert "while checking worker" in diagnostic,diagnostic
            assert stored()==(record,hold)
            assert_checkout_held(bb,ctx)
            assert bb("thread","background-tasks","list",retired,context=ctx)["backgroundTasks"]==[task]
            assert not (root/"unexpected-stop").exists()
            unavailable=root/"fail-task-detail"
            unavailable.touch()
            try:
                bb("thread","tell",parent,pending["notice"],context=ctx)
                report=until(lambda:next((e for e in events(root) if e["action"]=="parent-report"
                    and e.get("notification")==workflow and "task details unavailable" in e.get("settlement","")),None))
                assert all(value in report["settlement"] for value in (run,call,retired)),report
                assert report["disposition"]=="pending" and stored()==(record,hold)
            finally:
                unavailable.unlink()
            (root/"inventory-ready").unlink()
            page_start=len(pages())
            command_id="replacement-shell-command"
            command_description="Check predecessor files"
            pause.touch()
            try:
                bb("thread","tell",parent,pending["notice"],context=ctx)
                until((root/"inventory-ready").exists)
                archived_page,=[page for page in pages()[page_start:] if page["archived"] and page["rows"]]
                activity=dict(archived_page["rows"])[retired]
                assert activity["activeWorkflowCount"]==1 and activity["activeBackgroundCommandCount"]==0,activity
                stock_background_event(root,retired,task_id,description,completed=True)
                stock_background_event(root,retired,command_id,command_description,task_type="local_bash")
                command,=bb("thread","background-tasks","list",retired,context=ctx)["backgroundTasks"]
                assert command["itemId"]==command_id and command["taskType"]=="local_bash",command
            finally:
                pause.unlink()
            report=until(lambda:next((e for e in events(root) if e["action"]=="parent-report"
                and e.get("notification")==workflow and command_id in e.get("settlement","")),None))
            diagnostic=report["settlement"]
            assert report["nextAction"]=="check after settlement",report
            assert all(value in diagnostic for value in (run,call,retired)),diagnostic
            assert "active workflow count 1: task details unavailable (1 missing)" in diagnostic,diagnostic
            assert f"Additional background tasks observed: {command_id} ({command_description})" in diagnostic,diagnostic
            assert report["disposition"]=="pending" and stored()==(record,hold)
            assert_checkout_held(bb,ctx)
            assert not (root/"unexpected-stop").exists()
            stock_background_event(root,retired,command_id,command_description,completed=True,task_type="local_bash")
            assert not bb("thread","background-tasks","list",retired,context=ctx)["backgroundTasks"]
            bb("thread","tell",parent,pending["notice"],context=ctx)
            print(json.dumps(dict(case="recovery-inventory", run=run, call=call, worker=retired, item=task_id,
                                  description=description, coverageHeld=True, lateTaskHeld=True, disappearanceHeld=True,
                                  stopRequests=0)))
        if case in ("content","mode"):
            file=specs/"arrival/spec.md"
            expected=next(e for e in baseline if e["path"]=="arrival/spec.md")[case]
            if case=="content":
                file.write_text("Owner edit after the move\n")
                actual=hashlib.sha256(file.read_bytes()).hexdigest()
            else:
                file.chmod(file.stat().st_mode ^ 0o100)
                expected=format(expected,"o")
                actual=format(file.stat().st_mode,"o")
            changed=inventory(root_spec)
            (root/"pause-observe").unlink()
            report=until(lambda:parent_event("parent-report",notification=workflow))
            reason=f"{file} expected {case} {expected}, observed {actual}"
            assert report["disposition"]=="inspection" and report["inspectionReason"]==reason,report
            assert report["stockStatus"]=="succeeded" and not report.get("outcome"),report
            assert report["checkoutReleased"] is False and report["inspection"]["differences"]==[reason]
            if case=="content":
                verdict=calls_for(workflow)[-1]["result"]
                observation=next(e["outcome"] for e in events(root) if e["action"]=="observation")
                assert verdict==observation["workflowResult"] and verdict["kind"]=="awaiting-writer-settlement"
                assert report["callResult"]==verdict and "settlement" not in report,report
                assert any("native OpenSpec Archive" in process for process in report["processes"]),report
                assert report["summary"].startswith("Inspection required. "+reason),report
                assert f"Checkout and spec root {specs} remain held." in report["summary"],report
                assert report["nextAction"]=="owner inspection",report
            def inspect():
                state=bb("openspec-loop","resume",submission["handoff"],context=ctx)
                assert not state["submit"]
                if state.get("inspection",{}).get("observation"): return state
            for _ in range(2):
                state=until(inspect)
                assert state["disposition"]=="inspection" and state["inspectionReason"]==reason, state
                assert state["inspection"]["differences"]==[reason] and not state.get("outcome")
                assert state["checkoutReleased"] is False
                assert state==bb("openspec-loop","status",submission["handoff"],context=ctx)
                current, held=stored()
                assert not current.get("closed") and held==hold and inventory(root_spec)==changed
                assert run_ids()==runs_before_reconcile and live_count()==1
            assert_checkout_held(bb,ctx)
            print(json.dumps(dict(case=case, disposition=state["disposition"], reason=reason, live=1, held=True)))
            return
        def reported():
            errors=[e for e in events(root) if e["action"]=="error"]
            if errors: raise RuntimeError(str(errors[-1]))
            return parent_event("parent-report",notification=workflow,disposition="confirmed-archive")
        report=until(reported,120)
        assert report["disposition"]=="confirmed-archive" and report["stockStatus"]=="succeeded",report
        assert report["checkoutReleased"] is True
        result=report["outcome"]
        record, hold=stored()
        assert hold is None and record["outcome"]==result and record["closed"]
        assert run_ids()==runs_before_reconcile and live_count()==1
        assert result["archive"]==intent["destination"] and result["checks"]==intent["checks"] and result["checks"]
        assert inventory(specs)==intent["expected"] and result["differences"]==[]
        # Replay the exact notice as a duplicate delivery.
        bb("thread","tell",parent,report["notice"],context=ctx)
        until(lambda:sum(e==report for e in events(root))==2)
        assert run_ids()==runs_before_reconcile and live_count()==1
        if case=="fresh":
            terminal=parent_resume_report(bb,ctx,root,submission["handoff"])
            assert terminal["workflowId"]==workflow and terminal["stockStatus"]=="succeeded",terminal
            assert terminal["disposition"]=="confirmed-archive" and terminal["checkoutReleased"],terminal
            assert terminal["outcome"]==result and run_ids()==runs_before_reconcile and live_count()==1
        calls=calls_for(workflow)
        assert [c["phase"] for c in calls]==["Review","Apply","Verify","Archive"]
        if case=="verify-settlement":
            same_failed_call()
            assert calls[-2]["source"]=="live" and calls[-2]["result"]["kind"]=="clean"
            assert not (root/"unexpected-worker-control").exists()
        else:
            assert len({c["childThreadId"] for c in calls})==4
        for phase in ["Apply","Verify"]:
            call=next(c for c in calls if c["phase"]==phase)
            worker=[e for e in events(root) if e.get("thread")==call["childThreadId"]]
            assert [e["action"] for e in worker][:2]==["cleared","opened"]
            # Stock relays only Loop's compact receipt. The original evidence is read from Loop's saved acceptance.
            if "receipt" in call["result"]:
                assert re.fullmatch(r"loop-rc-v1:[0-9a-f]{64}",call["result"]["receipt"]),call["result"]
                assert set(call["result"])<={"receipt","kind"} and call["result"]["kind"]==("clean" if phase=="Verify" else "done"),call["result"]
                saved=next(a for a in stored()[0]["acceptances"] if a["call"]==call["id"])
                assert saved["result"]["evidence"].endswith("fixture-"+phase.lower()+"-change"),saved
            else:
                assert call["result"]["evidence"].endswith("fixture-"+phase.lower()+"-change")
        assert result["kind"]=="success" and (checkout/"greeting.txt").read_text()=="Hello\n"
        if case=="recovery": assert not (root/"leftover-check-ran").exists()
        assert bb("openspec-loop","status",submission["handoff"],context=ctx)["outcome"]==result
        assert live_count()==1
        archive_call=calls[-1]
        assert archive_call["phase"]=="Archive" and archive_call["source"]=="live"
        trace=events(root)
        archive_events=[e for e in trace if e.get("thread")==archive_call["childThreadId"] and e["action"]!="waiting"]
        actions=[e["action"] for e in archive_events]
        if case=="fresh":
            checked=[(e["stage"], e["thread"]) for e in trace
                     if e["action"]=="assignment-checked" and e["runId"]==workflow]
            assert checked==[(c["phase"], c["childThreadId"]) for c in calls[:-1]], checked
            assert actions==["cleared","early-observe","helper-launch","live-archive","observation"], actions
            action=archive_events[0]["nextAction"]
            assert action["kind"]=="run-helper" and archive_events[1]["nextAction"]==action
            assert action["handoff"]==submission["handoff"] and action["attempt"]==original["args"]["attempt"]
            assert "requires a recorded archive intent" in archive_events[1]["reason"]
            assert trace.index(archive_events[1]) < next(i for i,e in enumerate(trace) if e["action"]=="native-invocation")
            waiting=archive_events[-1]["outcome"]["workflowResult"]
            assert archive_call["result"]==waiting==report["callResult"] and waiting["kind"]=="awaiting-writer-settlement"
            assert "pending full writer settlement" in waiting["evidence"]
            assert not any(e["action"]=="result-correction" for e in archive_events)
        elif case!="verify-settlement":
            assert actions==["cleared","helper-launch","live-archive"], actions
        if case=="fresh":
            # Supply the model through args so stock resolves it at dispatch.
            script = """export const meta = { name: "dispatch-rejection", description: "Check an unavailable worker model" };
phase("Review");
return await agent("Review", args.selection);"""
            missing_model = "unavailable-fixture-model"
            args = dict(selection=dict(provider=WORKER_PROVIDER, model=missing_model, reasoningLevel=WORKER_REASONING,
                                       title="Rejected fixture worker"))
            assert bb("workflows","validate","--script",script,context=ctx)["valid"]
            rejected_run=bb("workflows","run","--script",script,"--args",json.dumps(args),context=ctx)["runId"]
            until(lambda: bb("workflows","status",rejected_run,context=ctx)["status"]=="failed")
            until(lambda:parent_event("parent-unmatched",notification=rejected_run))
            run_row,page=history_for(rejected_run)
            assert run_row["type"]=="run" and run_row["status"]=="failed" and run_row["phase"]=="Review"
            assert missing_model in run_row["error"] and "not available" in run_row["error"]
            assert page["type"]=="page" and page["totalCalls"]==0
            threads=bb("thread","list","--project",project_id,"--include-hidden","--include-archived",context=ctx)
            assert all(thread["title"]!="Rejected fixture worker" for thread in threads)
        print(json.dumps(dict(case=case, disposition="confirmed-archive", archive=result["archive"], checks=result["checks"],
                              live=1, held=False, archiveDistribution=native["distribution"], nativePid=native["pid"])))
        write_greeting_plan(root_spec/"changes"/"reuse-checkout","Reuse greeting","reuse")
        (root/"block-reuse").touch()
        if case=="verify-settlement":
            pause_correction=root/"pause-correction-dispatch"
            pause_correction.touch()
            instance.add_cleanup(pause_correction.unlink,missing_ok=True)
        reused=bb("openspec-loop","start","reuse-checkout",context=ctx)
        assert reused["workflowId"] and reused["handoff"]!=submission["handoff"]
        def missing_skill():
            return bb("openspec-loop","status",reused["handoff"],context=ctx).get("latest")
        rejected=until(missing_skill)
        assert rejected["phase"]=="Review" and rejected["result"]["kind"]=="blocked",rejected
        assert "Reuse fixture blocked Review" in rejected["result"]["evidence"]
        if case=="verify-settlement":
            ready=root/(pause_correction.name+".ready")
            until(ready.exists)
            thread=ready.read_text()
            assert thread==rejected["child"]
            correction,=calls_for(reused["workflowId"])
            assert correction["repairAttempts"]==1 and correction["childThreadId"]==thread
            with ThreadPoolExecutor(max_workers=1) as pool:
                stop=pool.submit(bb,"workflows","stop",reused["workflowId"],context=ctx)
                try:
                    until(lambda:stock_status(bb,ctx,reused["workflowId"])["status"]=="cancelled")
                    cancelled,=calls_for(reused["workflowId"])
                    assert cancelled["status"]=="cancelled" and cancelled["repairAttempts"]==1
                    rows=retained_worker_events(root,thread)
                    assert [seq for seq,*_ in rows]==list(range(1,len(rows)+1))
                    spawn_only,=[data for _,kind,data,_ in rows if kind=="client/turn/requested"]
                    assert spawn_only["source"]=="spawn"
                    idle=bb("thread","show",thread,context=ctx)["thread"]
                    assert (idle["status"],idle["runtime"]["displayStatus"])==("idle","idle"),idle
                    saved=fixture_record(root,reused["handoff"])
                    before=fixture_dispatches(root)
                    for action in ("resume","close"):
                        try:
                            bb("openspec-loop",action,reused["handoff"],context=ctx)
                        except RuntimeError as error:
                            assert all(value in str(error) for value in (reused["workflowId"],cancelled["id"],thread,
                                "Unresolved corrective send coverage for repair count 1")),error
                        else:
                            raise AssertionError(f"{action} passed with a corrective send held before request recording")
                    assert fixture_record(root,reused["handoff"])==saved and fixture_dispatches(root)==before
                    assert_checkout_held(bb,ctx)
                    bb("thread","archive",thread,context=ctx)
                finally:
                    pause_correction.unlink()
                assert stop.result()["stopped"]
        until(lambda:any(e.get("notification")==reused["workflowId"] for e in events(root)))
        bb("thread","wait",rejected["child"],"--status","idle","--timeout","30s",context=ctx)
        if case=="verify-settlement":
            # ACP's generic JSON-RPC error carries no retry classification. Add
            # only that fixture input to the persisted error before stock's
            # turn.failed listener reads it. Stock still validates the failed
            # request, schedules the retry, queues it and records its delivery.
            assert re.fullmatch(r"thr_[a-z0-9]+",thread)
            with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
                db.execute(f"""CREATE TRIGGER classify_fixture_error AFTER INSERT ON events
                    WHEN NEW.thread_id='{thread}' AND NEW.type='provider/error'
                    BEGIN
                      UPDATE events SET data=json_set(data,'$.errorInfo',
                        json('{{"category":"internal","providerCode":null,"httpStatusCode":503}}'))
                      WHERE id=NEW.id;
                    END""")
            pause_retry=root/"pause-retry-dispatch"
            pause_retry.write_text(thread)
            try:
                bb("thread","unarchive",thread,context=ctx)
                # Prepare a fixture no-op ahead of the hook lock. Stock's
                # explicit queue send bypasses hooks while the retry is paused.
                bb("thread","tell",thread,"Controlled no-op during a pre-recording automatic retry",
                   "--send-at","10m",context=ctx)
                noop,=bb("thread","queue","list",thread,context=ctx)
                bb("thread","tell",thread,"LOOP_FIXTURE_RETRYABLE_ERROR",context=ctx)
                until((root/(pause_retry.name+".ready")).exists,25)
                retry_root=[data for _,kind,data,_ in retained_worker_events(root,thread)
                    if kind=="client/turn/requested"][-1]
                assert retry_root["input"][0]["text"].endswith("LOOP_FIXTURE_RETRYABLE_ERROR")
                assert bb("thread","queue","send",thread,noop["id"],context=ctx)["delivery"]=="sent"
                def completed_noop():
                    observed=retained_worker_events(root,thread)
                    for _,kind,data,_ in reversed(observed):
                        if kind=="turn/completed":
                            return observed if data["status"]=="completed" else None
                rows=until(completed_noop,6)
                assert [seq for seq,*_ in rows]==list(range(1,len(rows)+1))
                assert not any(kind=="client/turn/requested" and data.get("retryOfRequestId")==retry_root["requestId"]
                    for _,kind,data,_ in rows)
                retry_status=plugin_route(url,ctx,["status",thread],plugin="provider-retry")
                retry_explanation=plugin_route(url,ctx,["explain",thread],plugin="provider-retry")
                assert json.loads(retry_status["stdout"])["retries"]==[]
                assert json.loads(retry_explanation["stdout"])["diagnostic"] is None
                for action in ("resume","close"):
                    refusal=plugin_route(url,ctx,[action,reused["handoff"]],plugin="openspec-loop")
                    assert refusal["exitCode"]==1,refusal
                    assert all(value in refusal["stdout"] for value in (reused["workflowId"],cancelled["id"],thread,
                        "Unresolved automatic retry for failed request "+retry_root["requestId"])),refusal
                assert fixture_record(root,reused["handoff"])==saved and fixture_dispatches(root)==before
            finally:
                pause_retry.unlink()
                with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
                    db.execute("DROP TRIGGER classify_fixture_error")
            assert_checkout_held(bb,ctx)
            scheduled=until(lambda:bb("provider-retry","explain",thread,context=ctx)["diagnostic"],25)
            queued,=bb("provider-retry","status",thread,context=ctx)["retries"]
            assert scheduled["requestId"]==retry_root["requestId"] and scheduled["decision"]["kind"]=="retry"
            assert queued["threadId"]==thread
            bb("provider-retry","retry",thread,context=ctx)
            bb("thread","wait",thread,"--status","idle","--timeout","30s",context=ctx)
            rows=retained_worker_events(root,thread)
            delivered,=[data for _,kind,data,_ in rows if kind=="client/turn/requested" and
                data.get("retryOfRequestId")==retry_root["requestId"]]
            assert delivered["retryAttempt"]==2
            finished_turn,=[turn for _,kind,data,turn in rows if kind=="turn/input/accepted" and
                data["clientRequestId"]==delivered["requestId"]]
            assert any(kind=="turn/completed" and turn==finished_turn and data["status"]=="completed"
                       for _,kind,data,turn in rows)
            assert bb("provider-retry","status",thread,context=ctx)["retries"]==[]
            after_retry=bb("openspec-loop","status",reused["handoff"],context=ctx)
            assert "Unresolved corrective send coverage" in after_retry["settlement"],after_retry
            assert after_retry["checkoutReleased"] is False
            assert not (root/"unexpected-worker-control").exists()
            script='''export const meta = { name: "stock-correction", description: "Inspect stock dispatch provenance" };
return await agent("Return the fixture reply", {
  schema: { type: "object", properties: { ready: { type: "boolean" } }, required: ["ready"] }
});'''
            probe=stock_launch(url,ctx,script,{})
            until(lambda:stock_status(bb,ctx,probe)["status"]=="failed",60)
            correction,=calls_for(probe)
            assert correction["repairAttempts"]==3 and "after 2 corrective turns" in correction["error"]
            thread=correction["childThreadId"]
            rows=retained_worker_events(root,thread)
            assert [seq for seq,*_ in rows]==list(range(1,len(rows)+1))
            root_request,*corrective=[data for _,kind,data,_ in rows if kind=="client/turn/requested"]
            assert root_request["source"]=="spawn"
            assert len(corrective)==2
            for ordinal,data in enumerate(corrective,1):
                assert data["source"]=="tell" and data["originPluginId"]=="workflows"
                assert f"Corrective turn {ordinal} of 2." in data["input"][0]["text"]
            print(json.dumps(dict(case="verify-settlement-evidence", predecessor=previous, failedCall=failed["id"],
                failedRequest=spawn["requestId"], completedNoOp=manual["requestId"], worker=failed["childThreadId"],
                retryDecision=retry["decision"]["kind"], restartBeforeRequestHeld=True, lateBackgroundHeld=True,
                archivedRestartRejected=True, correctionBeforeRequestHeld=True, inTurnRepairCall=apply_call["id"],
                automaticRetryBeforeRequestHeld=True, automaticRetryDelivered=delivered["requestId"],
                correctionOrdinals=[1,2], checkoutReused=True)))

def interrupted_trial(case, bb, root, ctx, parent, submission, workflow, checkout, stored, history_for, calls_for, parent_event):
    """A failed Verify with a missed parent notice: background recovery continues after a restart, and an owner stop holds."""
    handoff=submission["handoff"]
    fields=("id","childThreadId","phase","status","result","error","finishedAt")
    def failed_verify():
        rows=history_for(workflow)
        calls=[row for row in rows if row["type"]=="call"]
        if rows[0]["status"]=="succeeded" and calls and calls[-1]["phase"]=="Verify" and calls[-1]["status"]=="failed":
            return calls[-1]
    failed=until(failed_verify,240)
    original={key:failed[key] for key in fields}
    before_calls=[{key:call[key] for key in fields} for call in calls_for(workflow)]
    run_fields=("id","status","phase","result","error","finishedAt","args","resumedFromRunId")
    before_run={key:history_for(workflow)[0].get(key) for key in run_fields}
    # The refusals stay confined to the predecessor: the flag is gone before any successor can be dispatched.
    (root/"fail-verify").unlink()
    (root/"fail-verify-message").unlink()
    until(lambda:parent_event("parent-notice",notification=workflow))
    assert not [e for e in events(root) if e["action"] in ("parent-report","advance-receipt")]
    bb("plugin","disable","openspec-loop")
    bb("plugin","enable","openspec-loop")
    due=failed["finishedAt"]+60_000
    cleared=lambda:[e for e in events(root) if e["action"]=="cleared"]
    if case=="interrupted-stop":
        wait=(due-5_000)/1000-time.time()
        if wait>0: time.sleep(wait)
        bb("openspec-loop","stop",handoff,context=ctx)
        before=(len(cleared()),len(fixture_dispatches(root)),len(bb("workflows","list",context=ctx)))
        # Past the due time and another scheduler interval.
        time.sleep(max(0,due/1000-time.time())+75)
        record,_=stored()
        assert (len(cleared()),len(fixture_dispatches(root)),len(bb("workflows","list",context=ctx)))==before
        assert before[1]==1 and before[2]==1
        assert not record.get("closed") and record.get("ownerStopped") is True
        assert (record.get("recoveryBudget") or {}).get("used",0)==0
        status=bb("openspec-loop","status",handoff,context=ctx)
        assert status["checkoutReleased"] is False and status["workflowId"]==workflow
        assert status["recoverySummary"]["state"]=="stopped" and status["recoverySummary"]["budget"]["used"]==0
        assert {key:history_for(workflow)[0].get(key) for key in run_fields}==before_run
        assert [{key:call[key] for key in fields} for call in calls_for(workflow)]==before_calls
        print(json.dumps(dict(case=case,workflow=workflow,heldAfterStop=True)))
        return
    until(lambda:stored()[0].get("closed"),420)
    record,_=stored()
    step=next(s for s in record["automatic"] if s["kind"]=="deferral")
    assert step["confirmed"] is True and step["signal"]=="ENOTFOUND" and step["run"]==workflow
    assert record["recoveryBudget"]["used"]==1 and len(record["recoveryBudget"]["slots"])==1
    successor=record["workflowId"]
    assert successor!=workflow and history_for(successor)[0]["resumedFromRunId"]==workflow
    assert sorted(row["id"] for row in bb("workflows","list",context=ctx))==sorted([workflow,successor])
    assert len(fixture_dispatches(root))==2
    calls=calls_for(successor)
    assert [(c["phase"],c["source"]) for c in calls]==[("Verify","live"),("Archive","live")],calls
    assert calls[0]["status"]=="succeeded" and calls[0]["childThreadId"]!=failed["childThreadId"]
    assert [{key:call[key] for key in fields} for call in calls_for(workflow)]==before_calls
    assert {key:calls_for(workflow)[-1][key] for key in fields}==original
    assert {key:history_for(workflow)[0].get(key) for key in run_fields}==before_run
    assert len([e for e in events(root) if e["action"]=="native-invocation"])==1
    assert record["outcome"]["kind"]=="success" and record["closed"] is True
    status=bb("openspec-loop","status",handoff,context=ctx)
    assert status["disposition"]=="confirmed-archive" and status["checkoutReleased"] is True
    assert not [e for e in events(root) if e["action"] in ("parent-report","advance-receipt")]
    assert not (root/"unexpected-worker-control").exists()
    print(json.dumps(dict(case=case,workflow=workflow,successor=successor,singleSuccessor=True,singleArchive=True)))

def fixture_parent(bb, base, project, machine, directory):
    thread=bb("thread","spawn","--project",project,"--environment",str(directory),"--machine",machine,
              "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","Ready",context=base)
    owner=thread.get("thread",thread)["id"]
    ctx={**base,"BB_THREAD_ID":owner}
    bb("thread","wait",owner,"--status","idle","--timeout","30s",context=ctx)
    return ctx,bb("thread","show",owner,context=base)["environment"]["id"]

def parent_resume_report(bb, ctx, root, handoff):
    parent=ctx["BB_THREAD_ID"]
    bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
    bb("thread","tell",parent,"LOOP_FIXTURE_RESUME",context=ctx)
    until(lambda:any(e.get("thread")==parent and e["action"]=="parent-launch-outcome" and e["handoff"]==handoff
                     for e in events(root)))
    bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
    output=bb("thread","output",parent,context=ctx)["output"]
    assert "::workflow-preview" not in output and "BB will wake this thread" not in output,output
    return json.loads(output)

def seed_worker_inventory(root, run, call, worker):
    # Give the copied predecessor worker the oldest activity. Newer unrelated
    # Workflows rows force the SDK to find it beyond the first stock page.
    retired="thr_fixture_retired"
    with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
        db.execute("""INSERT INTO threads
            (id, project_id, environment_id, provider_id, title, status, archived_at, latest_attention_at,
             created_at, updated_at, origin_kind, origin_plugin_id, visibility, lifecycle_owner_thread_id,
             created_by_user_id)
            SELECT ?, project_id, environment_id, provider_id, 'Superseded predecessor fixture', 'idle', 1, 1,
                   1, 1, origin_kind, origin_plugin_id, 'hidden', lifecycle_owner_thread_id, created_by_user_id
            FROM threads WHERE id=?""",(retired,worker))
        db.execute("INSERT INTO thread_plugin_metadata VALUES (?, 'workflows', ?)",
                   (retired,json.dumps(dict(workflowWorker=1,runId=run,callId=call,
                        originThreadId=db.execute("SELECT lifecycle_owner_thread_id FROM threads WHERE id=?",(worker,)).fetchone()[0]))))
        # Preserve positive dispatch and turn evidence for the seeded replacement.
        original=db.execute("""SELECT id,environment_id,scope_kind,turn_id,provider_thread_id,sequence,
            type,item_id,item_kind,data,created_at,parent_tool_call_id FROM events WHERE thread_id=?""",(worker,)).fetchall()
        assert original
        requests={}
        for row in original:
            if row[6]=="client/turn/requested":
                identifier=json.loads(row[9])["requestId"]
                requests[identifier]="creq_"+("3" if identifier[5]=="2" else "2")+identifier[6:]
        def rekey(value):
            if isinstance(value,dict):
                return {key:rekey(item) for key,item in value.items()}
            if isinstance(value,list):
                return [rekey(item) for item in value]
            return requests.get(value,value) if isinstance(value,str) else value
        db.executemany("""INSERT INTO events
            (id,thread_id,environment_id,scope_kind,turn_id,provider_thread_id,sequence,type,item_id,item_kind,
             data,created_at,parent_tool_call_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (("retired-"+row[0],retired,*row[1:9],json.dumps(rekey(json.loads(row[9]))),*row[10:]) for row in original))
        now=int(time.time()*1000)
        db.executemany("""INSERT INTO threads
            (id, project_id, environment_id, provider_id, title, status, latest_attention_at, created_at,
             updated_at, origin_kind, origin_plugin_id, created_by_user_id)
            SELECT ?, project_id, environment_id, provider_id, 'Unrelated fixture', 'idle', ?, ?, ?,
                   origin_kind, origin_plugin_id, created_by_user_id FROM threads WHERE id=?""",
            ((f"thr_fixture_{index}",now+index,now+index,now+index,worker) for index in range(201)))
        db.commit()
    return retired

def retained_worker_events(root, worker):
    with contextlib.closing(sqlite3.connect((root/"instance/bb.db").as_uri()+"?mode=ro",uri=True)) as db:
        return [(seq,kind,json.loads(data),turn) for seq,kind,data,turn in db.execute(
            "SELECT sequence,type,data,turn_id FROM events WHERE thread_id=? ORDER BY sequence",(worker,))]

def add_foreground_item(db, worker, cwd="/"):
    item_id="unmatched-"+worker
    turn,session,environment=db.execute(
        "SELECT turn_id,provider_thread_id,environment_id FROM events WHERE thread_id=? AND type='turn/completed' ORDER BY sequence DESC LIMIT 1",
        (worker,)).fetchone()
    sequence=db.execute("SELECT MAX(sequence)+1 FROM events WHERE thread_id=?",(worker,)).fetchone()[0]
    data=json.dumps(dict(providerThreadId=session,item=dict(type="commandExecution",id=item_id,
                    command="printf fixture",status="pending",cwd=cwd,approvalStatus=None)))
    db.execute("""INSERT INTO events
        (id,thread_id,environment_id,scope_kind,turn_id,provider_thread_id,sequence,type,item_id,item_kind,data,created_at)
        VALUES (?,?,?,'turn',?,?,?,'item/started',?,'commandExecution',?,?)""",
        (item_id,worker,environment,turn,session,sequence,item_id,data,int(time.time()*1000)))
    return item_id

def stock_background_event(root, worker, item_id, description, completed=False, task_type="local_workflow", owner_stopped=False):
    item=dict(type="backgroundTask",id=item_id,taskType=task_type,description=description,
              status="completed" if completed else "pending",taskStatus="completed" if completed else "running",
              skipTranscript=False,foreground=False,stoppable=True)
    if owner_stopped:
        item.update(status="interrupted",taskStatus="stopped",ownerStopped=True)
    with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
        sequence=db.execute("SELECT COALESCE(MAX(sequence), 0) + 1 FROM events WHERE thread_id=?", (worker,)).fetchone()[0]
        turn,session=db.execute("""SELECT turn_id,provider_thread_id FROM events
            WHERE thread_id=? AND type='turn/started' ORDER BY sequence DESC LIMIT 1""",(worker,)).fetchone()
        db.execute("""INSERT INTO events
            (id, thread_id, environment_id, scope_kind, turn_id, provider_thread_id, sequence, type, item_id, item_kind, data, created_at)
            SELECT ?, id, environment_id, ?, ?, ?, ?, ?, ?, 'backgroundTask', ?, ? FROM threads WHERE id=?""",
            (item_id+("-completed" if completed else "-started"),
             "thread" if completed else "turn",None if completed else turn,session,sequence,
             "item/backgroundTask/completed" if completed else "item/started",
             item_id,json.dumps(dict(item=item,providerThreadId=session)),int(time.time()*1000),worker))
        db.commit()

def assert_checkout_held(bb,context):
    try: bb("openspec-loop","start","other-change",context=context)
    except RuntimeError as error: assert "owning parent" in str(error),error
    else: raise AssertionError("Unsettled checkout was released")

def fixture_record(root, handoff):
    path=root/"instance/plugins/openspec-loop/data.db"
    with contextlib.closing(sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)) as db:
        return json.loads(db.execute("SELECT body FROM workflow_handoffs WHERE id=?", (handoff,)).fetchone()[0])

def fixture_dispatches(root):
    path=root/"dispatch.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

def plugin_route(url, ctx, argv, plugin="workflows"):
    request=Request(url+"/api/v1/plugins/"+plugin+"/cli",data=json.dumps({
        "argv":[*argv,"--json"],"projectId":ctx["BB_PROJECT_ID"],"threadId":ctx["BB_THREAD_ID"],
    }).encode(),headers={"Content-Type":"application/json"})
    with urlopen(request,timeout=55) as response:
        return json.load(response)

def stock_launch(url, ctx, source, args):
    response=plugin_route(url,ctx,["run","--script",source,"--args",json.dumps(args)])
    assert response["exitCode"]==0, response
    return json.loads(response["stdout"])["runId"]

def stock_status(bb, ctx, run_id):
    return bb("workflows","status",run_id,context=ctx)

def node_free_fixture(bb, base, project, machine, root, workspace, case, env):
    package=fixture_package(root,case=case)
    bb("plugin","install",str(package),"--yes")
    (workspace/"openspec/changes").mkdir(parents=True)
    (workspace/"openspec/specs").mkdir()
    (workspace/"openspec/config.yaml").write_text("schema: spec-driven\n")
    write_worker_skills(workspace)
    (root/"node-free-proposal").mkdir()
    write_greeting_plan(workspace/"openspec/changes/show-greeting")
    source=subprocess.check_output([NODE,"--input-type=module","-e",
        'import {workflowSource} from "./src/workflow.ts"; process.stdout.write(workflowSource)'],
        cwd=package,text=True)
    ctx,_=fixture_parent(bb,base,project,machine,workspace)
    submission=bb("openspec-loop","start","show-greeting",context=ctx)
    run_id=submission["workflowId"]
    assert run_id and not submission["submit"], submission
    def route_audit():
        return [json.loads(line) for line in (root/"route.jsonl").read_text().splitlines()]
    def validations():
        return [row for row in route_audit() if isinstance(row,list) and row[0]=="validate"]
    first, selection=validations()
    assert first==["validate","--script",source,"--json"]
    assert len(selection)==4 and selection[:2]==["validate","--script"] and selection[3]=="--json"
    assert "loop-selection-check" in selection[2]
    assert all(json.dumps(value) in selection[2] for value in worker_selection().values())
    def active_worker():
        trace=events(root)
        errors=[event for event in trace if event["action"]=="error"]
        assert not errors, errors
        return any(event["action"]=="pagination-worker-active" for event in trace)
    until(active_worker,240)
    def stock_inventory():
        response=subprocess.check_output([NODE,CLI,"workflows","history",run_id,"--limit","100"],
                                         env={**env,**ctx},cwd=workspace,text=True,timeout=55)
        run,*calls,page=(json.loads(line) for line in response.splitlines())
        assert run["id"]==run_id and page["nextCursor"] is None and page["totalCalls"]==len(calls)
        assert len(calls)>10 and all(
            call["type"]=="call" and call["source"]=="live" and call["childThreadId"] for call in calls)
        return run,calls
    active,calls=stock_inventory()
    assert active["status"]==calls[-1]["status"]=="running" and calls[-1]["phase"]=="Review", (active,calls[-1])
    stopped=bb("openspec-loop","stop",submission["handoff"],context=ctx)
    assert stopped["stopped"] is True, stopped
    assert [row for row in route_audit() if isinstance(row,list) and row[:2]==["stop",run_id]]==[
        ["stop",run_id,"--json"]]
    def terminal_run():
        status=stock_status(bb,ctx,run_id)
        return status if status["status"]=="cancelled" else None
    terminal=until(terminal_run)
    _,calls=stock_inventory()
    call_ids=[call["id"] for call in calls]
    offset=len(route_audit())
    status=bb("openspec-loop","status",submission["handoff"],context=ctx)
    assert (status["workflowId"],status["stockStatus"])==(run_id,terminal["status"]),status
    assert validations()==[first,selection]
    audit=route_audit()[offset:]
    begin={"strict":"begin","runId":run_id}
    end={"strict":"end","runId":run_id,"callIds":call_ids}
    assert [row for row in audit if isinstance(row,dict)]==[begin,end],audit
    strict_requests=audit[audit.index(begin)+1:audit.index(end)]
    cursors=list(range(0,len(call_ids),10))
    assert len(cursors)>1
    assert strict_requests==[["history",run_id,"--cursor",str(cursor),"--limit","10","--json"] for cursor in cursors]
    print(json.dumps(dict(case=case,run=run_id,stockStatus=status["stockStatus"],calls=len(call_ids),strictCursors=cursors)))

def ownership_fixture(bb, base, project, machine, checkout, root, url):
    ctx, original=fixture_parent(bb,base,project,machine,checkout)
    other=root/"other"
    other.mkdir()
    other_ctx, moved=fixture_parent(bb,base,project,machine,other)
    assert original!=moved
    def move(to):
        # Apply the same committed thread environment change inside this disposable BB fixture.
        with contextlib.closing(sqlite3.connect(root/"instance/bb.db",timeout=10)) as db:
            changed=db.execute("UPDATE threads SET environment_id=? WHERE id=?", (to,ctx["BB_THREAD_ID"]))
            assert changed.rowcount==1
            db.commit()
        assert bb("thread","show",ctx["BB_THREAD_ID"],context=ctx)["environment"]["id"]==to
    def paused_action(argv, drop=False):
        pause=root/"pause-launch"
        ready=root/"launch-ready"
        ready.unlink(missing_ok=True)
        pause.touch()
        if drop: (root/"drop-ack").touch()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(bb,"openspec-loop",*argv,context=ctx)
            try:
                until(lambda: ready.exists() or future.done())
                if not ready.exists():
                    raise AssertionError(f"Action completed before the launch pause: {future.result()}")
                move(moved)
            finally: pause.unlink(missing_ok=True)
            result=future.result(timeout=55)
        (root/"drop-ack").unlink(missing_ok=True)
        return result

    alias=root/"checkout-alias"
    alias.symlink_to(checkout, target_is_directory=True)
    start=["start","show-greeting","--checkout",str(checkout)]
    alias_start=[*start[:-1],str(alias)]
    denied=paused_action(start)
    assert not denied.get("workflowId") and original in denied["submissionDiagnostic"] and moved in denied["submissionDiagnostic"], denied
    assert bb("openspec-loop",*start,context=ctx)["handoff"]==denied["handoff"]
    assert len(fixture_dispatches(root))==1
    wrong,=bb("workflows","list",context=ctx)
    assert wrong["environmentId"]==moved
    until(lambda:any(e.get("runId")==wrong["id"] and e["action"]=="waiting" for e in events(root)))
    assert not any(e.get("runId")==wrong["id"] and e["action"]=="cleared" for e in events(root))
    abandoned=bb("openspec-loop","close",denied["handoff"],"--abandon-unbound",denied["attempt"],context=ctx)
    assert abandoned["disposition"]=="owner-closed" and "outcome unknown" in abandoned["ownerClosure"]["reason"]
    bb("workflows","stop",wrong["id"],context=other_ctx)
    move(original)

    def stop_after_clearance(run_id):
        until(lambda:any(e.get("runId")==run_id and e["action"]=="cleared" for e in events(root)))
        bb("workflows","stop",run_id,context=ctx)
        (root/"pause-first").unlink()
        child=next(e["thread"] for e in events(root) if e.get("runId")==run_id and e["action"]=="cleared")
        bb("thread","wait",child,"--status","idle","--timeout","30s",context=ctx)
    (root/"pause-first").touch()
    bound=bb("openspec-loop",*start,context=ctx)
    assert bound.get("workflowId") and bound["handoff"]!=denied["handoff"]
    replay=bb("openspec-loop",*alias_start,context=ctx)
    assert all(replay[key]==bound[key] for key in ["handoff","attempt","workflowId"]), replay
    assert fixture_record(root,bound["handoff"])["request"]["checkout"]==str(checkout)
    stop_after_clearance(bound["workflowId"])
    decision={"id":"saved-decision","question":"What evidence should resume carry?",
              "evidence":"Recorded independently","consequence":"Carry the exact owner answer","planRevision":False}
    # Seed a saved unanswered decision after settlement, then use the installed owner answer command.
    with contextlib.closing(sqlite3.connect(root/"instance/plugins/openspec-loop/data.db",timeout=10)) as db:
        db.execute("UPDATE workflow_handoffs SET body=json_set(body,'$.decision',json(?)) WHERE id=?",
                   (json.dumps(decision),bound["handoff"]))
        db.commit()
    answer=chr(34)*35000
    answered=plugin_route(url,ctx,["answer",bound["handoff"],bound["attempt"],decision["id"],
                                  "--answer",answer], "openspec-loop")
    assert answered["exitCode"]==0 and json.loads(answered["stdout"])["accepted"]
    before=fixture_record(root,bound["handoff"])
    assert before["answers"][-1]["answer"]==answer
    assert bb("openspec-loop",*start,context=ctx)["workflowId"]==before["workflowId"]
    assert len(fixture_dispatches(root))==2
    resume=["resume",bound["handoff"]]
    restored=paused_action(resume)
    expected_rejection="bb workflows failed: Cannot resume workflow run "+bound["workflowId"]+" from a different environment or folder"
    assert restored.get("workflowId")==bound["workflowId"] and restored.get("rejectedResume",{}).get("diagnostic")==expected_rejection, \
        {key:restored.get(key) for key in ("workflowId","rejectedResume","submissionDiagnostic")}
    restored_record=fixture_record(root,bound["handoff"])
    assert restored_record=={**before,"rejectedResume":restored["rejectedResume"]}
    assert len(bb("workflows","list",context=ctx))==2
    move(original)
    (root/"pause-first").touch()
    resumed=bb("openspec-loop",*resume,context=ctx)
    assert resumed.get("workflowId") and resumed["workflowId"]!=bound["workflowId"],resumed
    stop_after_clearance(resumed["workflowId"])
    payload=fixture_dispatches(root)[-1]
    wire=plugin_route(url,ctx,["history",resumed["workflowId"],"--cursor","0","--limit","10"])
    run=json.loads(wire["stdout"].splitlines()[0])
    assert run["args"]==payload["args"] and run["args"]["answers"][-1]["answer"]==answer
    assert run["resumedFromRunId"]==bound["workflowId"]
    lost=paused_action(resume,drop=True)
    assert not lost.get("workflowId") and "retention coverage" in lost["submissionBlocker"],lost
    assert "different environment or folder" in (root/"lost-ack").read_text()
    assert fixture_record(root,bound["handoff"])["predecessor"]==resumed["workflowId"]
    assert len(bb("workflows","list",context=ctx))==3
    assert len(fixture_dispatches(root))==5
    print(json.dumps(dict(case="ownership", wrongEnvironmentDenied=True, restoredResume=True, aliasReplay=True,
                          largeResumeBound=True, lostRejectionPending=True)))

def retention_fixture(bb, base, project, machine, checkout, root, url):
    ctx,_=fixture_parent(bb,base,project,machine,checkout)
    filler='export const meta = {name:"filler",description:"Retention fixture"}; return "ok";'
    old=stock_launch(url,ctx,filler,{})
    until(lambda:stock_status(bb,ctx,old)["status"]=="succeeded")
    bb("plugin","config","workflows","set","retentionDays","1")
    start=["start","show-greeting"]
    (root/"drop-before").touch()
    crashed=bb("openspec-loop",*start,context=ctx)
    (root/"drop-before").unlink()
    assert crashed.get("submissionBlocker") and not crashed.get("workflowId")
    (root/"owner").write_text(ctx["BB_THREAD_ID"])
    (root/"submission.json").write_text(json.dumps(crashed))
    try:
        blocked=parent_resume_report(bb,ctx,root,crashed["handoff"])
    finally:
        (root/"owner").unlink()
        (root/"submission.json").unlink()
    assert blocked["handoff"]==crashed["handoff"] and not blocked.get("workflowId"),blocked
    assert blocked["submissionBlocker"]==crashed["submissionBlocker"],blocked
    assert blocked["submissionDiagnostic"]==crashed["submissionDiagnostic"],blocked
    assert len(bb("workflows","list",context=ctx))==1
    assert bb("openspec-loop",*start,context=ctx)["handoff"]==crashed["handoff"]
    assert len(fixture_dispatches(root))==1
    bb("openspec-loop","close",crashed["handoff"],"--abandon-unbound",crashed["attempt"],context=ctx)
    (root/"drop-ack").touch()
    pending=bb("openspec-loop",*start,context=ctx)
    (root/"drop-ack").unlink()
    ack=json.loads((root/"lost-ack").read_text())
    first=json.loads(ack["stdout"])["runId"]
    request=fixture_dispatches(root)[-1]
    assert len(fixture_dispatches(root))==2 and "retention coverage" in pending["submissionBlocker"]
    bb("workflows","stop",first,context=ctx)
    def inspect(hint=None):
        options=["--workflow",hint] if hint else []
        report=bb("openspec-loop","status",pending["handoff"],*options,context=ctx)
        assert not report.get("workflowId") and "retention coverage" in report["submissionBlocker"],report
        assert not fixture_record(root,pending["handoff"]).get("closed")
    inspect(first)
    bb("plugin","disable","workflows")
    bb("plugin","enable","workflows")
    inspect(first)

    def removed():
        return first not in [row["id"] for row in bb("workflows","list",context=ctx)]
    bb("plugin","disable","workflows")
    offset=root/"clock-offset"
    offset.write_text(str(2*86400000))
    try:
        bb("plugin","enable","workflows")
        until(removed,75)
    finally:
        offset.unlink(missing_ok=True)
    inspect(first)
    surviving=stock_launch(url,ctx,request["script"],request["args"])
    bb("workflows","stop",surviving,context=ctx)
    for hint in (None,first,surviving):
        inspect(hint)
    for index in range(48):
        item=stock_launch(url,ctx,filler,{"index":index})
        until(lambda:stock_status(bb,ctx,item)["status"]=="succeeded")
    page=bb("workflows","list","--limit","50",context=ctx)
    assert len(page)==50 and page[-1]["id"]==old and surviving in [row["id"] for row in page], page
    assert page[-1]["createdAt"]<fixture_record(root,pending["handoff"])["reservedAt"]
    inspect(surviving)
    duplicate=stock_launch(url,ctx,request["script"],request["args"])
    bb("workflows","stop",duplicate,context=ctx)
    inspect(duplicate)
    assert bb("openspec-loop",*start,context=ctx)["handoff"]==pending["handoff"]
    assert len(fixture_dispatches(root))==2
    print(json.dumps(dict(case="retention", restart=True, pruned=first, surviving=surviving, coverage="pending")))

def events(root):
    file=root/"events.jsonl"
    return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []
if __name__=="__main__":
    stop_on_signals()
    cases=["fresh","phase-models","phase-models-no-primary","recovery","content","mode","close-apply","close-archive","ownership","retention","stale-release","archive-dispatch","apply-drift","apply-drift-limit","verify-settlement","verify-only","verify-fallback","missing-exit","interrupted-restart","interrupted-stop"]
    parser=argparse.ArgumentParser()
    parser.add_argument("--case", choices=[*cases, "node-free-path"])
    selected=parser.parse_args().case
    for case in [selected] if selected else cases:
        with tempfile.TemporaryDirectory(prefix="loop-stock-") as temp:
            root=Path(temp).resolve()
            try: run(root, case)
            except Exception:
                print("Fixture events",events(root)[-40:])
                reused=root/"reused-status.json"
                if reused.exists(): print("Reused handoff status",reused.read_text())
                pattern="*.log" if case=="node-free-path" else "*stdio.log"
                for file in [root/"daemon.log",root/"server.log",*(root/"instance/logs").glob(pattern)]:
                    if file.exists(): print(file.name,file.read_text(errors="replace")[-1100:])
                raise
