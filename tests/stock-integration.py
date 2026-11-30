"""Exercise the packaged plugin in a disposable stock BB server, host and project."""
import contextlib
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import tempfile
import time

REPO = Path(__file__).resolve().parents[1]
CLI = Path(os.environ.get("BB_CLI") or shutil.which("bb")).resolve()
APP = Path(os.environ.get("BB_APP_PACKAGE", CLI.parents[2]))
NODE = shutil.which("node")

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

def run(root):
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
               "nativeSkillRoots":{"project":["fixture-skills"]}}
        bb("plugin","config","provider-acp","set","customAgents",json.dumps([agent]))
        bb("plugin","install",str(REPO),"--yes")
        root_spec=checkout/"openspec"
        (root_spec/"specs").mkdir(parents=True)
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
                  "--provider","acp-loop-fixture","--model","fixture","--prompt","LOOP_FIXTURE_START",context=base)
        parent=thread.get("thread",thread)["id"]
        ctx={**base,"BB_THREAD_ID":parent}
        def prepared():
            errors=[e for e in events(root) if e["action"]=="error"]
            if errors: raise RuntimeError(str(errors[-1]))
            return json.loads((root/"submission.json").read_text())
        submission=until(prepared)
        assert submission["submit"] and not (checkout/".bb/workflows").exists()
        assert bb("workflows","validate","--script",submission["script"],context=ctx)["valid"]
        sibling=bb("thread","spawn","--project",project_id,"--environment",str(checkout),"--machine",m["id"],
                   "--provider","acp-loop-fixture","--model","fixture","--prompt","LOOP_FIXTURE_SIBLING",context=base)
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
        workflow=launch_resume(until(prepare_resume))
        (root/"drop-response").touch()
        until(lambda:any(e["action"]=="live-archive" for e in events(root)),120)
        (root/"drop-response").unlink()
        recovery=until(prepare_resume)
        assert recovery["args"]["entry"]=="reconcile"
        recovery_id=launch_resume(recovery)
        def outcome():
            errors=[e for e in events(root) if e["action"]=="error"]
            if errors: raise RuntimeError(str(errors[-1]))
            status=bb("openspec-loop","status",submission["handoff"],context=ctx)
            if status.get("outcome"): return status["outcome"]
            if status["state"] in ["failed","succeeded","cancelled"]: raise RuntimeError(str(status))
        result=until(outcome,120)
        assert sum(e["action"]=="live-archive" for e in events(root))==1
        def reported():
            return any(e["action"]=="parent-report" and e.get("outcome")==result for e in events(root))
        until(reported)
        # Repeat the origin notification after its first delivery acknowledgement is lost.
        bb("thread","tell",parent,"LOOP_FIXTURE_READ",context=ctx)
        until(lambda:sum(e.get("outcome")==result and e["action"]=="parent-report" for e in events(root))>=2)
        history=root/"history.jsonl"
        with history.open("w") as out:
            subprocess.run([CLI,"workflows","history",workflow,"--limit","100"],env={**env,**ctx},cwd=checkout,stdout=out,check=True)
        calls=[v for line in history.read_text().splitlines() if (v:=json.loads(line))["type"]=="call"]
        assert [c["phase"] for c in calls]==["Review","Apply","Verify","Archive"]
        assert len({c["childThreadId"] for c in calls})==4
        for phase in ["Apply","Verify"]:
            call=next(c for c in calls if c["phase"]==phase)
            worker=[e for e in events(root) if e.get("thread")==call["childThreadId"]]
            assert [e["action"] for e in worker][:2]==["cleared","opened"]
            assert call["result"]["evidence"].endswith("fixture-"+phase.lower()+"-change")
        assert result["kind"]=="success" and (checkout/"greeting.txt").read_text()=="Hello\n"
        assert bb("openspec-loop","status",submission["handoff"],context=ctx)["outcome"]==result
        assert any(e["action"]=="cleared" and e["stage"]=="Archive" and e["runId"]==recovery_id for e in events(root))
        # Check the installed entry points against public examples and try a new
        # proposal whose selected skill disappears before the first live call.
        help_text=subprocess.check_output([CLI,"openspec-loop","--help"],env={**env,**ctx},cwd=checkout,text=True)
        for command in ["start","status","stop","resume","answer","resolve","legacy","phase"]:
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
    with tempfile.TemporaryDirectory(prefix="loop-stock-") as temp:
        root=Path(temp).resolve()
        try: run(root)
        except Exception:
            print("Fixture events",events(root)[-8:])
            for file in [root/"daemon.log",root/"server.log",*list((root/"instance/logs").glob("*stdio.log"))]:
                if file.exists(): print(file.name,file.read_text(errors="replace")[-1100:])
            raise
