"""
CLI entry point for ThistleMini (`python -m zeno.mini`).
"""

from __future__ import annotations

import argparse
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="zeno.mini", description="ThistleMini background sidekick")
    parser.add_argument("--selftest", action="store_true", help="Run ThistleMini self-test suite and exit")
    parser.add_argument("--minimized", action="store_true", help="Start minimized in system tray")
    args = parser.parse_args(argv)

    if args.selftest:
        from zeno.mini.selftest import run_selftest
        return run_selftest()

    from zeno.mini.app import ThistleMiniApp
    app = ThistleMiniApp(start_minimized=args.minimized)
    return app.run()


if __name__ == "__main__":
    raise SystemExit(main())
