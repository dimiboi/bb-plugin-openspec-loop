"""Exercise the packaged plugin in a disposable stock BB server, host and project."""
import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import sqlite3
import subprocess
import tempfile
import time

REPO = Path(__file__).resolve().parents[1]
CLI = Path(os.environ.get("BB_CLI") or shutil.which("bb")).resolve()
APP = Path(os.environ.get("BB_APP_PACKAGE", CLI.parents[2]))
NODE = shutil.which("node")
WORKER_PROVIDER = "acp-loop-fixture"
WORKER_MODEL = "fixture"
WORKER_REASONING = "medium"

def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

def until(fn, timeout=45):
    deadline = time.monotonic() + timeout
    while True:
        try:
            value = fn()
            if value:
                return value
        except (OSError, ValueError, subprocess.CalledProcessError):
            pass
        if time.monotonic() > deadline:
            raise RuntimeError("Timed out waiting for " + fn.__name__)
        time.sleep(.3)

@contextlib.contextmanager
def service(script, args, env, log):
    with log.open("w") as output:
        proc = subprocess.Popen([NODE, str(APP / "dist" / script), *args], env=env,
                                stdout=output, stderr=output, start_new_session=True)
        try:
            yield
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(8)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()

def inventory(directory):
    return sorted((dict(path=str(path.relative_to(directory)), mode=path.stat().st_mode,
                        content=hashlib.sha256(path.read_bytes()).hexdigest())
                   for path in directory.rglob("*") if path.is_file()), key=lambda entry: entry["path"])

def fixture_package(root):
    package = root / "plugin"
    shutil.copytree(REPO, package, symlinks=True,
                    ignore=lambda directory, _: {".git", "dist"} if Path(directory) == REPO else set())
    workflow = package / "src/workflow.ts"
    source = workflow.read_text()
    production = 'export const workerSelection = { provider: "codex", model: "gpt-6.2-sol", reasoningLevel: "medium" };'
    assert source.count(production) == 1
    selection = dict(provider=WORKER_PROVIDER, model=WORKER_MODEL, reasoningLevel=WORKER_REASONING)
    workflow.write_text(source.replace(production, f"export const workerSelection = {json.dumps(selection)};"))
    return package

def run(root, case):
    server, daemon = port(), port()
    url = f"http://127.0.0.1:{server}"
    env = {k:v for k,v in os.environ.items() if not k.startswith("BB_")}
    env.update(BB_DATA_DIR=str(root/"instance"), BB_SERVER_URL=url, BB_SERVER_PORT=str(server),
               BB_HOST_DAEMON_PORT=str(daemon), BB_CLI=str(CLI), OPENSPEC_TELEMETRY="0", DO_NOT_TRACK="1")
    env["npm_config_cache"]=str(root/"npm-cache")
    # Reuse the stock build toolchain when it is already installed locally.
    cache=Path(os.environ.get("BB_DATA_DIR",Path.home()/".bb"))/"plugins"
    for toolchain in cache.glob("toolchain-*"):
        if toolchain.is_dir() and ".staging" not in toolchain.name:
            shutil.copytree(toolchain,root/"instance"/"plugins"/toolchain.name,symlinks=True)
    checkout=root/"project"
    checkout.mkdir()
    subprocess.run(["git","init","-q",str(checkout)], check=True)
    def bb(*args, context=None):
        result=subprocess.run([CLI,*args,"--json"], cwd=checkout,env={**env,**(context or {})},capture_output=True,text=True,timeout=55)
        if result.returncode: raise RuntimeError("bb " + " ".join(args[:2]) + ": " + (result.stderr or result.stdout)[-1400:])
        return json.loads(result.stdout)
    def listening():
        with socket.create_connection(("127.0.0.1",server),.25): return True
    with contextlib.ExitStack() as stack:
        stack.enter_context(service("bb-server.js",["--data-dir",env["BB_DATA_DIR"],"--server-bind-host","127.0.0.1","--server-port",str(server)],env,root/"server.log"))
        until(listening)
        stack.enter_context(service("bb-host-daemon.js",["join","--server-url",url,"--host-daemon-port",str(daemon)],env,root/"daemon.log"))
        def machine():
            value=bb("machine","list")
            return next((m for m in value if m["status"]=="connected"),None)
        m=until(machine)
        project=bb("project","create","--name","Loop integration","--root",str(checkout),"--machine",m["id"])
        project_id=project.get("project",project)["id"]
        base={"BB_PROJECT_ID":project_id}
        bb("plugin","enable","workflows")
        bb("plugin","enable","provider-acp")
        agent={"id":"loop-fixture","displayName":"Loop fixture","command":NODE,
               "args":[str(REPO/"tests/fixtures/agent.mjs")],"env":{"LOOP_FIXTURE_ROOT":str(root)},
               "nativeReasoning":{"configId":"reasoning","supportedLevels":[WORKER_REASONING],"defaultLevel":WORKER_REASONING},
               "nativeSkillRoots":{"project":["fixture-skills"]}}
        bb("plugin","config","provider-acp","set","customAgents",json.dumps([agent]))
        bb("plugin","install",str(fixture_package(root)),"--yes")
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
        (change/"specs"/"greeting").mkdir(parents=True)
        (root_spec/"config.yaml").write_text("schema: spec-driven\n")
        for file,contents in {".openspec.yaml":"schema: spec-driven","proposal.md":"## Why\nPeople need greetings.\n\n## What Changes\nGreet the user.",
             "design.md":"## Decisions\nUse greeting.txt.","tasks.md":"- [ ] Create greeting.txt",
             "specs/greeting/spec.md":"## ADDED Requirements\n\n### Requirement: Greeting\nThe application SHALL greet users.\n\n#### Scenario: Read greeting\n- **WHEN** read\n- **THEN** it says Hello"}.items():
            (change/file).write_text(contents+"\n")
        for name in ["apply-change","verify-change","update-change","propose"]:
            path=checkout/"fixture-skills"/("openspec-"+name)/"SKILL.md"
            path.parent.mkdir(parents=True)
            path.write_text("---\nname: openspec-"+name+"\ndescription: Fixture skill.\n---\nRecord the evidence word fixture-"+name+".\n")
        thread=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                  "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","LOOP_FIXTURE_START",context=base)
        parent=thread.get("thread",thread)["id"]
        ctx={**base,"BB_THREAD_ID":parent}
        def prepared():
            errors=[e for e in events(root) if e["action"]=="error"]
            if errors: raise RuntimeError(str(errors[-1]))
            return json.loads((root/"submission.json").read_text())
        submission=until(prepared)
        assert submission["submit"] and not (checkout/".bb/workflows").exists()
        validated=bb("workflows","validate","--script",submission["script"],context=ctx)
        assert validated["valid"]
        selection,=validated["literalSelections"]
        assert (selection["provider"],selection["model"],selection["reasoningLevel"]) == (
            WORKER_PROVIDER,WORKER_MODEL,WORKER_REASONING)
        def prepare_resume():
            try:
                prepared=bb("openspec-loop","resume",submission["handoff"],context=ctx)
                return prepared if prepared.get("submit") else None
            except RuntimeError as exc:
                if "active" in str(exc) or "terminal" in str(exc): return None
                raise
        def launch_resume(prepared):
            run_id=bb("workflows","run","--script",prepared["script"],"--args",json.dumps(prepared["args"]),
                      "--resume",prepared["resumeRunId"],context=ctx)["runId"]
            assert bb("openspec-loop","status",submission["handoff"],"--workflow",run_id,context=ctx)["workflowId"]==run_id
            return run_id
        def history_for(run_id):
            output=subprocess.check_output([CLI,"workflows","history",run_id,"--limit","100"],
                                           env={**env,**ctx},cwd=checkout,text=True)
            return [json.loads(line) for line in output.splitlines()]
        def calls_for(run_id):
            return [row for row in history_for(run_id) if row["type"]=="call"]
        if case.startswith("close-"):
            (root/case).touch()
        elif case == "fresh":
            (root/"early-observe").touch()
        elif case == "content":
            (root/"pause-observe").touch()
        else:
            (root/"drop-response").touch()
        if case == "recovery":
            sibling=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                       "--provider",WORKER_PROVIDER,"--model",WORKER_MODEL,"--prompt","LOOP_FIXTURE_SIBLING",context=base)
            sibling_ctx={**base,"BB_THREAD_ID":sibling.get("thread",sibling)["id"]}
            (root/"pause-first").touch()
            launch=bb("workflows","run","--script",submission["script"],"--args",json.dumps(submission["args"]),context=ctx)
            workflow=launch["runId"]
            # Drop the winning submission's acknowledgement. The child waits without
            # touching the workspace until the owner recovers the unique stock run.
            until(lambda:any(e["action"]=="waiting" for e in events(root)))
            assert not any(e["action"]=="cleared" for e in events(root))
            assert not (checkout/"greeting.txt").exists()
            bound=bb("openspec-loop","status",submission["handoff"],context=ctx)
            assert bound["workflowId"]==workflow
            until(lambda:any(e["action"]=="cleared" for e in events(root)))
            try: bb("openspec-loop","stop",submission["handoff"],context=sibling_ctx)
            except RuntimeError as exc: assert "owning parent" in str(exc)
            else: raise AssertionError("Sibling controlled a Loop handoff")
            bb("workflows","stop",workflow,context=sibling_ctx)
            (root/"pause-first").unlink()
            assert bb("openspec-loop","status",submission["handoff"],context=ctx)["state"]=="cancelled"
            (root/"direct-resume").write_text(submission["args"]["attempt"])
            separate=bb("workflows","run","--script",submission["script"],"--args",json.dumps(submission["args"]),
                        "--resume",workflow,context=sibling_ctx)["runId"]
            until(lambda:any(e["action"]=="separate-denied" for e in events(root)))
            assert not any(e["action"]=="cleared" and e.get("runId")==separate for e in events(root))
            (root/"direct-resume").unlink()
            workflow=launch_resume(until(prepare_resume))
        else:
            workflow=bb("workflows","run","--script",submission["script"],"--args",json.dumps(submission["args"]),context=ctx)["runId"]
            bb("openspec-loop","status",submission["handoff"],"--workflow",workflow,context=ctx)

        def stored():
            database=root/"instance/plugins/openspec-loop/data.db"
            with contextlib.closing(sqlite3.connect(database.as_uri()+"?mode=ro", uri=True)) as db:
                record=json.loads(db.execute("SELECT body FROM workflow_handoffs WHERE id=?", (submission["handoff"],)).fetchone()[0])
                hold=db.execute("SELECT handoff,intent FROM workflow_archive_holds WHERE host=? AND root=?",
                                (record["hostId"], str(checkout))).fetchone()
            return record, hold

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
            before=inventory(checkout)
            key=workflow if phase=="Archive" else submission["handoff"]
            status=bb("openspec-loop","close",key,context=ctx)
            assert status["disposition"]=="owner-closed" and status["stockStatus"]=="succeeded", status
            assert status["phase"]==phase and status["ownerClosure"]["callResult"]["kind"]=="blocked"
            assert stored()[0]=={**record,"closed":True,"ownerClosure":status["ownerClosure"]} and stored()[1] is None
            assert inventory(checkout)==before
            new=bb("openspec-loop","start","next-change","--brief","Move on.",context=ctx)
            assert new["submit"] and new["handoff"]!=submission["handoff"]
            for command in ["status","close","resume"]:
                for key in [workflow,submission["handoff"]]:
                    assert bb("openspec-loop",command,key,context=ctx)==status
            assert inventory(checkout)==before
            print(json.dumps(dict(case=case, disposition=status["disposition"], phase=phase, stock=status["stockStatus"])))
            return

        until(lambda:any(e["action"]=="live-archive" for e in events(root)),120)
        record, hold=stored()
        intent=record["intent"]
        assert intent["baseline"]==baseline and inventory(specs)==intent["expected"]
        assert not change.exists() and Path(intent["destination"]).is_dir()
        def live_count():
            return sum(e["action"]=="native-invocation" for e in events(root))
        assert live_count()==1
        if case != "fresh":
            assert hold==(submission["handoff"],intent["id"])
        if case in ("mode","recovery"):
            (root/"drop-response").unlink()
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
            if case=="content":
                (root/"pause-observe").unlink()
                until(lambda:any(e.get("notification")==workflow for e in events(root)))
                verdict=calls_for(workflow)[-1]["result"]
                assert verdict["kind"]=="blocked" and json.loads(verdict["evidence"])==stored()[0]["inspection"]
            def inspect():
                state=bb("openspec-loop","resume",submission["handoff"],context=ctx)
                assert not state["submit"]
                if state.get("inspection",{}).get("observation"): return state
            for _ in range(2):
                state=until(inspect)
                reason=f"{file} expected {case} {expected}, observed {actual}"
                assert state["disposition"]=="inspection" and state["inspectionReason"]==reason, state
                assert state["inspection"]["differences"]==[reason] and not state.get("outcome")
                assert stored()[1]==hold and inventory(root_spec)==changed and live_count()==1
            print(json.dumps(dict(case=case, disposition=state["disposition"], reason=reason, live=1, held=True)))
            return
        if case=="recovery":
            recovery=until(prepare_resume)
            assert recovery["args"]["entry"]=="reconcile"
            recovery_id=launch_resume(recovery)
        def outcome():
            errors=[e for e in events(root) if e["action"]=="error"]
            if errors: raise RuntimeError(str(errors[-1]))
            status=bb("openspec-loop","status",submission["handoff"],context=ctx)
            if status.get("outcome"):
                assert status["disposition"]=="confirmed-archive" and "stockStatus" in status
                return status["outcome"]
            if status["state"] in ["failed","succeeded","cancelled"]: raise RuntimeError(str(status))
        result=until(outcome,120)
        record, hold=stored()
        assert hold is None and record["outcome"]==result and record["closed"]
        assert result["archive"]==intent["destination"] and result["checks"]==intent["checks"] and result["checks"]
        assert inventory(specs)==intent["expected"] and result["differences"]==[]
        def reported():
            return any(e["action"]=="parent-report" and e.get("outcome")==result and
                       e.get("disposition")=="confirmed-archive" and e.get("stockStatus")=="succeeded"
                       for e in events(root))
        until(reported)
        # Repeat the origin notification after its first delivery acknowledgement is lost.
        bb("thread","tell",parent,"LOOP_FIXTURE_READ",context=ctx)
        until(lambda:sum(e.get("outcome")==result and e["action"]=="parent-report" for e in events(root))>=2)
        calls=calls_for(workflow)
        assert [c["phase"] for c in calls]==["Review","Apply","Verify","Archive"]
        assert len({c["childThreadId"] for c in calls})==4
        for phase in ["Apply","Verify"]:
            call=next(c for c in calls if c["phase"]==phase)
            worker=[e for e in events(root) if e.get("thread")==call["childThreadId"]]
            assert [e["action"] for e in worker][:2]==["cleared","opened"]
            assert call["result"]["evidence"].endswith("fixture-"+phase.lower()+"-change")
        assert result["kind"]=="success" and (checkout/"greeting.txt").read_text()=="Hello\n"
        assert bb("openspec-loop","status",submission["handoff"],context=ctx)["outcome"]==result
        assert live_count()==1
        archive_call=calls[-1] if case=="fresh" else calls_for(recovery_id)[-1]
        assert archive_call["phase"]=="Archive" and archive_call["source"]=="live"
        assert archive_call["result"]==dict(kind="done", evidence=result["archive"], checks=result["checks"], findings=[])
        trace=events(root)
        worker=[e for e in trace if e.get("thread")==archive_call["childThreadId"] and e["action"]!="waiting"]
        actions=[e["action"] for e in worker]
        if case=="fresh":
            assert actions==["cleared","early-observe","helper-launch","live-archive","observation"], actions
            action=worker[0]["nextAction"]
            assert action["kind"]=="run-helper" and worker[1]["nextAction"]==action
            assert action["handoff"]==submission["handoff"] and action["attempt"]==submission["args"]["attempt"]
            assert "requires a recorded archive intent" in worker[1]["reason"]
            assert trace.index(worker[1]) < next(i for i,e in enumerate(trace) if e["action"]=="native-invocation")
        else:
            assert actions==["cleared","observation"], actions
            assert worker[0]["nextAction"]["kind"]=="observe"
            assert sum(e["action"]=="helper-launch" for e in trace)==1
        assert worker[-1]["outcome"]==result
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
            run_row,page=history_for(rejected_run)
            assert run_row["type"]=="run" and run_row["status"]=="failed" and run_row["phase"]=="Review"
            assert missing_model in run_row["error"] and "not available" in run_row["error"]
            assert page["type"]=="page" and page["totalCalls"]==0
            threads=bb("thread","list","--project",project_id,"--include-hidden","--include-archived",context=ctx)
            assert all(thread["title"]!="Rejected fixture worker" for thread in threads)
        print(json.dumps(dict(case=case, disposition="confirmed-archive", archive=result["archive"], checks=result["checks"], live=1, held=False)))
        if case=="fresh": return
        assert any(e["action"]=="cleared" and e["stage"]=="Archive" and e["runId"]==recovery_id for e in events(root))
        # Check the installed entry points against public examples and try a new
        # proposal whose selected skill disappears before the first live call.
        help_text=subprocess.check_output([CLI,"openspec-loop","--help"],env={**env,**ctx},cwd=checkout,text=True)
        for command in ["start","status","stop","resume","answer","resolve","close","legacy","phase"]:
            assert command in help_text, command
        fresh=bb("openspec-loop","start","new-proposal","--brief","Prepare a new proposal.",context=ctx)
        assert fresh["args"]["entry"]=="propose" and fresh["args"]["brief"]=="Prepare a new proposal."
        source=checkout/"fixture-skills"/"openspec-propose"/"SKILL.md"
        source.unlink()
        new_run=bb("workflows","run","--script",fresh["script"],"--args",json.dumps(fresh["args"]),context=ctx)["runId"]
        bb("openspec-loop","status",fresh["handoff"],"--workflow",new_run,context=ctx)
        def missing_skill():
            state=bb("openspec-loop","status",fresh["handoff"],context=ctx)
            if state.get("latest"): return state["latest"]
        rejected=until(missing_skill)
        assert rejected["phase"]=="Propose" and rejected["result"]["kind"]=="blocked", rejected
        assert "Propose could not open openspec-propose" in rejected["result"]["evidence"]
        assert not (root_spec/"changes"/"new-proposal").exists()
        # The phase verdict is persisted before stock settles the call and notifies
        # the origin. Keep the disposable services alive for that final turn.
        until(lambda: any(e.get("notification")==new_run for e in events(root)))
        bb("thread","wait",rejected["child"],"--status","idle","--timeout","30s",context=ctx)
        bb("thread","wait",parent,"--status","idle","--timeout","30s",context=ctx)
        print(json.dumps({"workflow":workflow,"recovery":recovery_id,"checker":calls[2]["childThreadId"],"checks":result["checks"],"archive":result["archive"]}))
def events(root):
    file=root/"events.jsonl"
    return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []
if __name__=="__main__":
    cases=["fresh","recovery","content","mode","close-apply","close-archive"]
    parser=argparse.ArgumentParser()
    parser.add_argument("--case", choices=cases)
    selected=parser.parse_args().case
    for case in [selected] if selected else cases:
        with tempfile.TemporaryDirectory(prefix="loop-stock-") as temp:
            root=Path(temp).resolve()
            try: run(root, case)
            except Exception:
                print("Fixture events",events(root)[-8:])
                for file in [root/"daemon.log",root/"server.log",*list((root/"instance/logs").glob("*stdio.log"))]:
                    if file.exists(): print(file.name,file.read_text(errors="replace")[-1100:])
                raise
