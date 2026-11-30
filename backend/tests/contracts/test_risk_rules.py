"""마이그레이션 0007의 위험 규칙 기준 데이터가 AI 판정 기준(`ai_core.contract.risk.RULES`)과 같은지.

AI 쪽에서 규칙 이름이나 심각도를 바꾸면(예: SCRUM-227) 여기서 어긋남을 잡는다. DB 없음.
"""

import importlib.util
from pathlib import Path

from ai_core.contract.risk import RULES

MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "versions" / "0007_risk_rules.py"


def seeded_rules():
    spec = importlib.util.spec_from_file_location("risk_rules_0007", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.RULES


def test_seeded_rules_match_ai_rules():
    assert seeded_rules() == tuple(
        (rule.rule_id, rule.name, rule.severity) for rule in RULES.values()
    )
