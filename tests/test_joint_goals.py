"""Typed stdout conditions belong to one output, across CLI, replay, MCP and export."""

import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from aetiory import engine
from aetiory.diagnose import diagnose, parser
from aetiory.export import export_partial
from aetiory.mcp import Server


def exited(text):
    return {"schema": "target-outcome/1", "kind": "exit", "exit_code": 0,
            "stdout": text, "stderr": "", "exception": None}


class JointGoals(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.job = self.root / "batch.py"
        self.job.write_text(
            'import json\n'
            'def capacity():\n    return 0\n'
            'n = capacity()\n'
            'if n == 0:\n    raise ValueError("empty batch")\n'
            'print(json.dumps({"records": 9 if n is None else 8, "total": 0 if n is None else 3370}))\n'
        )

    def arguments(self, *flags):
        return parser().parse_args(["--script", str(self.job), "--out", str(self.root / "run"), *flags])

    def test_two_separate_matches_do_not_qualify_as_one_result(self):
        report = diagnose(self.arguments("--stdout-pointer", "/records", "--stdout-equals", "9",
                                         "--stdout-pointer", "/total", "--stdout-equals", "3370"))
        self.assertEqual(report["status"], "unresolved", report)
        self.assertNotIn("viewer_file", report)
        self.assertEqual(report["stdout_summary"], {
            "exit_zero_trials": 2, "all_matched_trials": 0,
            "checks": [{"pointer": "/records", "matched_trials": 1},
                       {"pointer": "/total", "matched_trials": 1}],
        })
        exported = export_partial(report["observation_file"], report["search_file"], "Count and total",
                                  self.root / "partial")
        data = json.loads(Path(exported["file"]).read_text())
        self.assertEqual(data["search"]["stdout_summary"], report["stdout_summary"])
        self.assertEqual([t["stdout_matches"] for t in data["search"]["trials"]],
                         [[True, False], [False, True], None])

    def test_agent_replay_and_export_retain_the_complete_goal(self):
        server = Server(self.root, self.root / "state")
        checks = [{"pointer": "/records", "equals": "8"}, {"pointer": "/total", "equals": "3370"}]
        report = server.call("diagnose_program", {"script": self.job.name, "stdout_checks": checks})
        self.assertEqual(report["status"], "diagnosed", report)
        self.assertEqual(report["stdout_summary"]["all_matched_trials"], 1)
        inspected = server.call("inspect_experiment", {"handle": report["diagnosis"]})
        self.assertEqual(inspected["stdout_summary"], report["stdout_summary"])
        selector = engine.outcome_selector(["/records", "/total"], ["8", "3370"])
        for key in ("intervention_file", "search_file", "replay_file"):
            self.assertEqual(json.loads(Path(report[key]).read_text())["selector"], selector)
        view = json.loads(Path(report["experiment_file"]).read_text())["experiments"][0]
        self.assertEqual(view["selector"], {**selector, "kind": "successful-exit"})
        self.assertTrue(all(view["guards"].values()))
        self.assertEqual(json.loads(view["artifacts"]["after"]["text"])["exit_code"], 0)

    def test_bad_goals_stop_before_observation(self):
        with patch("aetiory.engine.observe", side_effect=AssertionError("unexpected observation")):
            for flags in (
                ["--stdout-pointer", "/a", "--stdout-equals", "1", "--stdout-pointer", "/b"],
                ["--stdout-pointer", "/a", "--stdout-equals", "1", "--stdout-equals", "2"],
                ["--stdout-pointer", "/a", "--stdout-equals", "1"] * 2,
                ["--stdout-pointer", "", "--stdout-equals", '{"a":1,"a":2}'],
                ["--stdout-pointer", "", "--stdout-equals", "1e400"],
                ["--stdout-pointer", "/bad~2", "--stdout-equals", "1"],
            ):
                with self.subTest(flags=flags), self.assertRaises(engine.Refusal):
                    diagnose(self.arguments(*flags))
            with self.assertRaises(engine.Refusal):
                engine.outcome_selector([f"/{i}" for i in range(17)], ["1"] * 17)
            server = Server(self.root, self.root / "state")
            with self.assertRaises(ValueError):
                server.call("diagnose_program", {"script": self.job.name, "stdout_pointer": "/a",
                            "stdout_equals": "1", "stdout_checks": [{"pointer": "/b", "equals": "2"}]})
        self.assertFalse((self.root / "run").exists())

    def test_one_parse_and_exact_types(self):
        goal = engine.outcome_selector(["/a~1b/~0x/0", "/flag", "/none", "/other"],
                                       ["1.0", "true", "null", '{"x":1}'])
        valid = '{"a/b":{"~x":[1.0]},"flag":true,"none":null,"other":{"x":1}}'
        with patch("aetiory.engine.decode_artifact", wraps=engine.decode_artifact) as decode:
            self.assertTrue(engine.outcome_goal(exited(valid), goal))
            self.assertEqual(decode.call_count, 1)
        for changed in (valid.replace("1.0", "1"), valid.replace("true", "1"),
                        valid.replace('"x":1', '"x":true'), valid.replace("none", "missing"),
                        valid.replace('"flag":true', '"flag":false,"flag":true'),
                        valid.replace('"flag":true', '"unused":1e400,"flag":true')):
            with self.subTest(changed=changed):
                self.assertFalse(engine.outcome_goal(exited(changed), goal))

    def test_legacy_shapes_and_escaped_empty_key(self):
        self.assertEqual(engine.outcome_selector(None, None),
                         {"kind": "outcome", "stdout_pointer": None, "stdout_expected": None})
        self.assertEqual(engine.outcome_selector("/n", "0"),
                         {"kind": "outcome", "stdout_pointer": "/n", "stdout_expected": ["int", "0"]})
        goal = engine.outcome_selector(["", "/"], ['{"":null}', 'null'])
        self.assertTrue(engine.outcome_goal(exited('{"":null}'), goal))
        self.assertFalse(engine.outcome_goal(exited('{"":0}'), goal))

    def test_selected_fields_inside_and_beside_deep_stdout(self):
        goal = engine.outcome_selector(["/records", "/totals/0"], ["9", "3370"])
        for depth in (99, 100, 101, 500):
            with self.subTest(depth=depth):
                tree = "[" * depth + "0" + "]" * depth
                correct = '{"tree":' + tree + ',"records":9,"totals":[3370]}'
                wrong = '{"records":9.0,"totals":[3370],"tree":' + tree + '}'
                self.assertEqual(engine.outcome_result(exited(correct), goal), (True, [True, True]))
                self.assertEqual(engine.outcome_result(exited(wrong), goal), (False, [False, True]))
                leaf = engine.outcome_selector("/tree" + "/0" * depth, "0")
                self.assertTrue(engine.outcome_goal(exited(correct), leaf))
