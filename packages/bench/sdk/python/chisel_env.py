"""Zero-dependency Python Gym/Agent client for ChiselBench (`ChiselEnv`).

Connects to `node --experimental-strip-types benchmarks/chisel-bench/src/cli.ts serve-env`
over NDJSON stdio so Python RL/agent frameworks (OpenHands, Inspect AI, LangGraph, VERL,
PyTorch GRPO/PPO) can drive `ChiselEnv` directly with zero pip dependencies.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any, Dict, List, Optional


class ChiselEnvError(RuntimeError):
    """Raised when the ChiselBench stdio environment server returns an error."""


class ChiselEnv:
    """Gym/Agent-style Python client wrapping ChiselBench's stateful Node environment."""

    def __init__(
        self,
        repo_root: str | Path,
        regime: str = "full_dsl",
        feedback: str = "lint_slice2d",
        node_bin: str = "node",
    ) -> None:
        self.repo_root = Path(repo_root).resolve()
        monorepo_cli = self.repo_root / "packages" / "bench" / "src" / "cli.ts"
        standalone_cli = self.repo_root / "src" / "cli.ts"
        self.cli_path = monorepo_cli if monorepo_cli.exists() else standalone_cli
        if not self.cli_path.exists():
            raise FileNotFoundError(f"ChiselBench CLI not found at {monorepo_cli} or {standalone_cli}")

        self._req_id = 0
        self._proc = subprocess.Popen(
            [
                node_bin,
                "--no-warnings",
                "--experimental-strip-types",
                str(self.cli_path),
                "serve-env",
                f"--regime={regime}",
                f"--feedback={feedback}",
            ],
            cwd=str(self.repo_root),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )

    def _call(self, method: str, params: Optional[Dict[str, Any]] = None) -> Any:
        if self._proc.poll() is not None or self._proc.stdin is None or self._proc.stdout is None:
            raise ChiselEnvError("ChiselEnv subprocess is not running.")
        self._req_id += 1
        payload = {"id": self._req_id, "method": method, "params": params or {}}
        self._proc.stdin.write(json.dumps(payload) + "\n")
        self._proc.stdin.flush()

        line = self._proc.stdout.readline()
        if not line:
            raise ChiselEnvError(
                f"ChiselEnv server exited unexpectedly (exit code {self._proc.poll()})."
            )
        resp = json.loads(line)
        if not resp.get("ok"):
            raise ChiselEnvError(str(resp.get("error", "Unknown ChiselEnv RPC error")))
        return resp.get("result")

    def list_tasks(
        self,
        split: Optional[str] = None,
        track: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        params: Dict[str, Any] = {}
        if split:
            params["split"] = split
        if track:
            params["track"] = track
        return self._call("list_tasks", params)

    def tools(self) -> List[Dict[str, Any]]:
        return self._call("tools")

    def reset(
        self,
        task_id: str,
        regime: Optional[str] = None,
        feedback: Optional[str] = None,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {"task_id": task_id}
        if regime:
            params["regime"] = regime
        if feedback:
            params["feedback"] = feedback
        return self._call("reset", params)

    def step(self, action: Dict[str, Any]) -> Dict[str, Any]:
        return self._call("step", {"action": action})

    def tool_call(self, name: str, arguments: Dict[str, Any] | str) -> Dict[str, Any]:
        return self._call("tool_call", {"name": name, "arguments": arguments})

    def evaluate(self) -> Dict[str, Any]:
        return self._call("evaluate")

    def export_submission(self, model_id: Optional[str] = None) -> Dict[str, Any]:
        params = {"model_id": model_id} if model_id else {}
        return self._call("export_submission", params)

    def close(self) -> None:
        if self._proc.poll() is None:
            try:
                self._call("close")
            except Exception:
                pass
            self._proc.terminate()
            try:
                self._proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
                self._proc.wait(timeout=2)

    def __enter__(self) -> "ChiselEnv":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()
